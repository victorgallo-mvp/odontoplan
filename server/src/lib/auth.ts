// ─────────────────────────────────────────────────────────────────────────────
// Login por usuário. O app guarda dados de saúde (inclusive imagens), então em
// produção nada sobe sem APP_PASSWORD e toda rota exige sessão.
//
//  • APP_PASSWORD vazio (uso local): sem login.
//  • Sem nenhum usuário cadastrado: APP_PASSWORD serve só para criar o primeiro
//    administrador (POST /api/setup). Depois disso ela não entra mais no app.
//  • Sessão = token assinado (HMAC) com id do usuário e validade de 30 dias.
//    Usuário desativado ou com senha trocada perde a sessão.
// ─────────────────────────────────────────────────────────────────────────────
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { isProduction } from "./env.js";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "membro";
}
declare module "express-serve-static-core" {
  interface Request {
    user?: SessionUser;
  }
}

const appPassword = () => process.env.APP_PASSWORD ?? "";
export const isAuthEnabled = () => appPassword().length > 0;

export function assertAuthConfigured() {
  if (isProduction && !isAuthEnabled()) {
    throw new Error("APP_PASSWORD não definido. Em produção o OdontoPlan exige login (dados de pacientes). Defina a variável e reinicie.");
  }
}

const localSecret = randomBytes(32).toString("hex");
const secret = () => process.env.SESSION_SECRET || appPassword() || localSecret;
const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("hex");
const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// ── Senhas ───────────────────────────────────────────────────────────────────
export const MIN_PASSWORD = 8;
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  return safeEqual(scryptSync(password, salt, 64).toString("hex"), hash);
}

// ── Tokens ───────────────────────────────────────────────────────────────────
const DAY = 86_400_000;
/** O carimbo da senha entra na assinatura: trocar a senha invalida as sessões antigas. */
const stamp = (passwordHash: string) => passwordHash.slice(0, 12);
function sessionToken(user: { id: string; passwordHash: string }): string {
  const payload = `${user.id}.${Date.now() + 30 * DAY}`;
  return `v1.${payload}.${sign(`${payload}.${stamp(user.passwordHash)}`)}`;
}
function setupToken(): string {
  const exp = Date.now() + 30 * 60_000;
  return `setup.${exp}.${sign(`setup.${exp}`)}`;
}
function validSetupToken(token: unknown): boolean {
  if (typeof token !== "string") return false;
  const [kind, exp, sig] = token.split(".");
  return kind === "setup" && Number(exp) > Date.now() && !!sig && safeEqual(sig, sign(`setup.${exp}`));
}

// ── Limite de tentativas por IP (memória do processo) ────────────────────────
const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;
const attempts = new Map<string, { count: number; resetAt: number }>();
function blocked(ip: string): boolean {
  const e = attempts.get(ip);
  return !!e && e.resetAt > Date.now() && e.count >= MAX_ATTEMPTS;
}
function failed(ip: string) {
  const now = Date.now();
  const e = attempts.get(ip);
  attempts.set(ip, e && e.resetAt > now ? { ...e, count: e.count + 1 } : { count: 1, resetAt: now + WINDOW_MS });
}

const publicUser = (u: { id: string; name: string; email: string; role: string }): SessionUser => ({ id: u.id, name: u.name, email: u.email, role: u.role === "admin" ? "admin" : "membro" });

export async function needsSetup(): Promise<boolean> {
  return isAuthEnabled() && (await prisma.user.count()) === 0;
}

const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(200).optional(), password: z.string().max(200) });

export async function login(req: Request, res: Response) {
  if (!isAuthEnabled()) return res.json({ token: null, required: false });
  const ip = req.ip ?? "?";
  if (blocked(ip)) return res.status(429).json({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." });
  const body = loginSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "Informe e-mail e senha" });

  // Primeiro acesso: a senha de instalação libera a criação do administrador.
  if ((await prisma.user.count()) === 0) {
    if (!safeEqual(body.data.password, appPassword())) {
      failed(ip);
      return res.status(401).json({ error: "Senha de instalação incorreta" });
    }
    return res.json({ setup: true, setupToken: setupToken() });
  }

  const user = body.data.email ? await prisma.user.findUnique({ where: { email: body.data.email } }) : null;
  if (!user || !user.active || !verifyPassword(body.data.password, user.passwordHash)) {
    failed(ip);
    return res.status(401).json({ error: "E-mail ou senha incorretos" });
  }
  attempts.delete(ip);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  cache.delete(user.id);
  res.json({ token: sessionToken(user), user: publicUser(user) });
}

const setupSchema = z.object({
  setupToken: z.string(),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(MIN_PASSWORD).max(200),
});

export async function setup(req: Request, res: Response) {
  const body = setupSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: `Preencha nome, e-mail válido e senha com ao menos ${MIN_PASSWORD} caracteres` });
  if (!validSetupToken(body.data.setupToken)) return res.status(401).json({ error: "Sessão de instalação expirada. Entre de novo com a senha de instalação." });
  if ((await prisma.user.count()) > 0) return res.status(409).json({ error: "Já existe um administrador. Entre com e-mail e senha." });
  const clinic = await prisma.clinic.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
  const user = await prisma.user.create({
    data: { clinicId: clinic?.id ?? null, name: body.data.name, email: body.data.email, passwordHash: hashPassword(body.data.password), role: "admin", lastLoginAt: new Date() },
  });
  res.status(201).json({ token: sessionToken(user), user: publicUser(user) });
}

// Sessão válida por requisição; o usuário fica 30 s em cache para não ir ao banco toda vez.
const cache = new Map<string, { at: number; user: { id: string; name: string; email: string; role: string; active: boolean; passwordHash: string } | null }>();
export const forgetUser = (id: string) => cache.delete(id);

async function userFromToken(token: string): Promise<SessionUser | null> {
  const [version, id, exp, sig] = token.split(".");
  if (version !== "v1" || !id || !sig || !(Number(exp) > Date.now())) return null;
  let entry = cache.get(id);
  if (!entry || Date.now() - entry.at > 30_000) {
    entry = { at: Date.now(), user: await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, active: true, passwordHash: true } }) };
    cache.set(id, entry);
  }
  const u = entry.user;
  if (!u || !u.active || !safeEqual(sig, sign(`${id}.${exp}.${stamp(u.passwordHash)}`))) return null;
  return publicUser(u);
}

const OPEN_PATHS = new Set(["/health", "/login", "/setup"]);

/** Protege tudo em /api, menos saúde, login e instalação. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!isAuthEnabled() || req.method === "OPTIONS" || OPEN_PATHS.has(req.path)) return next();
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  userFromToken(token)
    .then((user) => {
      if (!user) return res.status(401).json({ error: "Sessão expirada. Entre novamente.", code: "auth_required" });
      req.user = user;
      next();
    })
    .catch(next);
}

/** Só administradores (com o login desligado, uso local, passa direto). */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isAuthEnabled() || req.user?.role === "admin") return next();
  res.status(403).json({ error: "Apenas administradores podem fazer isso." });
}
