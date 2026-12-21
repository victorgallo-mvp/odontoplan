// Rotas de usuários, imagens (paciente e biblioteca da clínica), casos modelo e
// padrão da apresentação. Montadas em /api, depois do requireAuth.
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { getDefaultClinic } from "../lib/clinic.js";
import { MIN_PASSWORD, forgetUser, hashPassword, isAuthEnabled, needsSetup, requireAdmin, verifyPassword } from "../lib/auth.js";
import { MODES, OPTION_KEYS, RECOMMENDED, clinicDefaults } from "../domain/presentation.js";
import { IMAGE_KINDS, TREATMENT_GROUPS, TREATMENT_LABEL } from "../domain/treatments.js";

export const media = Router();

type Req = express.Request;
type Res = express.Response;
const h = (fn: (req: Req, res: Res) => Promise<unknown>) => (req: Req, res: Res, next: express.NextFunction) => fn(req, res).catch(next);
const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : (v ?? ""));
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// ── Sessão e usuários ────────────────────────────────────────────────────────
media.get("/me", h(async (req, res) => {
  res.json({ authEnabled: isAuthEnabled(), setup: await needsSetup(), user: req.user ?? null });
}));

media.post("/me/password", h(async (req, res) => {
  if (!req.user) return res.status(400).json({ error: "Login desligado neste ambiente" });
  const body = z.object({ current: z.string().max(200), password: z.string().min(MIN_PASSWORD).max(200) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: `A nova senha precisa de ao menos ${MIN_PASSWORD} caracteres` });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
  if (!verifyPassword(body.data.current, user.passwordHash)) return res.status(400).json({ error: "Senha atual incorreta" });
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(body.data.password) } });
  forgetUser(user.id);
  res.json({ ok: true, relogin: true }); // a sessão atual deixa de valer
}));

const userSelect = { id: true, name: true, email: true, role: true, active: true, createdAt: true, lastLoginAt: true } as const;
const userSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(MIN_PASSWORD).max(200),
  role: z.enum(["admin", "membro"]).default("membro"),
});

media.get("/users", requireAdmin, h(async (_req, res) => {
  res.json(await prisma.user.findMany({ orderBy: { name: "asc" }, select: userSelect }));
}));

media.post("/users", requireAdmin, h(async (req, res) => {
  const body = userSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: `Preencha nome, e-mail válido e senha com ao menos ${MIN_PASSWORD} caracteres` });
  if (await prisma.user.findUnique({ where: { email: body.data.email } })) return res.status(409).json({ error: "Já existe um usuário com este e-mail" });
  const clinic = await prisma.clinic.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
  const created = await prisma.user.create({
    data: { clinicId: clinic?.id ?? null, name: body.data.name, email: body.data.email, role: body.data.role, passwordHash: hashPassword(body.data.password) },
    select: userSelect,
  });
  res.status(201).json(created);
}));

media.patch("/users/:id", requireAdmin, h(async (req, res) => {
  const body = userSchema.partial().extend({ active: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: `Dados inválidos (senha com ao menos ${MIN_PASSWORD} caracteres)` });
  const id = param(req.params.id);
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) return res.status(404).json({ error: "Usuário não encontrado" });
  const { password, ...rest } = body.data;
  // Nunca deixa a clínica sem administrador ativo.
  const losesAdmin = target.role === "admin" && target.active && (rest.role === "membro" || rest.active === false);
  if (losesAdmin && (await prisma.user.count({ where: { role: "admin", active: true, id: { not: id } } })) === 0) {
    return res.status(400).json({ error: "Este é o único administrador ativo. Promova outro usuário antes." });
  }
  const updated = await prisma.user.update({ where: { id }, data: { ...rest, ...(password ? { passwordHash: hashPassword(password) } : {}) }, select: userSelect });
  forgetUser(id);
  res.json(updated);
}));

// ── Imagens ──────────────────────────────────────────────────────────────────
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const rawImage = express.raw({ type: () => true, limit: MAX_IMAGE_BYTES });

/** Confere o tipo pelo conteúdo (não pelo que o cliente declarou). */
function sniff(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}
function readImage(req: Req): { data: Uint8Array<ArrayBuffer>; mimeType: string } {
  const buf = Buffer.isBuffer(req.body) ? req.body : null;
  const mimeType = buf ? sniff(buf) : null;
  if (!buf || !mimeType) throw new Error("Imagem inválida: envie JPEG, PNG ou WebP de até 8 MB");
  return { data: new Uint8Array(buf), mimeType };
}

const imageMeta = { id: true, patientId: true, scope: true, kind: true, caption: true, tooth: true, mimeType: true, size: true, createdAt: true } as const;
const kindSchema = z.enum(IMAGE_KINDS);

media.get("/patients/:id/images", h(async (req, res) => {
  const clinic = await getDefaultClinic();
  res.json(await prisma.image.findMany({ where: { clinicId: clinic.id, patientId: param(req.params.id), scope: "paciente" }, orderBy: { createdAt: "desc" }, select: imageMeta }));
}));

media.post("/patients/:id/images", rawImage, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const patient = await prisma.patient.findFirst({ where: { id: param(req.params.id), clinicId: clinic.id }, select: { id: true } });
  if (!patient) return res.status(404).json({ error: "Paciente não encontrado" });
  const kind = kindSchema.safeParse(req.query.kind);
  if (!kind.success) return res.status(400).json({ error: "Tipo de imagem inválido" });
  const { data, mimeType } = readImage(req);
  const created = await prisma.image.create({
    data: { clinicId: clinic.id, patientId: patient.id, scope: "paciente", kind: kind.data, caption: text(req.query.caption, 160), tooth: text(req.query.tooth, 40), mimeType, size: data.length, data },
    select: imageMeta,
  });
  res.status(201).json(created);
}));

media.get("/images/:id", h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const img = await prisma.image.findFirst({ where: { id: param(req.params.id), clinicId: clinic.id }, select: { data: true, mimeType: true } });
  if (!img) return res.status(404).json({ error: "Imagem não encontrada" });
  res.setHeader("Content-Type", img.mimeType);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(Buffer.from(img.data));
}));

media.patch("/images/:id", h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const body = z.object({ kind: kindSchema.optional(), caption: z.string().max(160).nullable().optional(), tooth: z.string().max(40).nullable().optional() }).parse(req.body);
  const r = await prisma.image.updateMany({ where: { id: param(req.params.id), clinicId: clinic.id, scope: "paciente" }, data: body });
  if (!r.count) return res.status(404).json({ error: "Imagem não encontrada" });
  res.json(await prisma.image.findUnique({ where: { id: param(req.params.id) }, select: imageMeta }));
}));

media.delete("/images/:id", h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const r = await prisma.image.deleteMany({ where: { id: param(req.params.id), clinicId: clinic.id, scope: "paciente" } });
  if (!r.count) return res.status(404).json({ error: "Imagem não encontrada" });
  res.json({ deleted: true });
}));

// ── Biblioteca da clínica: logo e casos modelo ───────────────────────────────
media.post("/library/logo", requireAdmin, rawImage, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const { data, mimeType } = readImage(req);
  const old = clinic.settings!.logoImageId;
  const img = await prisma.image.create({ data: { clinicId: clinic.id, scope: "clinica", kind: "logo", mimeType, size: data.length, data }, select: { id: true } });
  await prisma.clinicSettings.update({ where: { clinicId: clinic.id }, data: { logoImageId: img.id } });
  if (old) await prisma.image.deleteMany({ where: { id: old, clinicId: clinic.id } });
  res.status(201).json({ logoImageId: img.id });
}));

media.delete("/library/logo", requireAdmin, h(async (_req, res) => {
  const clinic = await getDefaultClinic();
  const old = clinic.settings!.logoImageId;
  await prisma.clinicSettings.update({ where: { clinicId: clinic.id }, data: { logoImageId: null } });
  if (old) await prisma.image.deleteMany({ where: { id: old, clinicId: clinic.id } });
  res.json({ logoImageId: null });
}));

media.patch("/library/brand", requireAdmin, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const { primaryColor } = z.object({ primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).parse(req.body);
  await prisma.clinic.update({ where: { id: clinic.id }, data: { primaryColor } });
  res.json({ primaryColor });
}));

const caseSchema = z.object({
  title: z.string().trim().min(2).max(80),
  treatment: z.enum(TREATMENT_GROUPS),
  description: z.string().trim().max(300).nullable().optional(),
  consent: z.boolean(),
  active: z.boolean().optional(),
});

media.get("/library/cases", h(async (_req, res) => {
  const clinic = await getDefaultClinic();
  res.json({
    treatments: TREATMENT_GROUPS.map((key) => ({ key, label: TREATMENT_LABEL[key] })),
    cases: await prisma.modelCase.findMany({ where: { clinicId: clinic.id }, orderBy: [{ treatment: "asc" }, { createdAt: "asc" }] }),
  });
}));

media.post("/library/cases", requireAdmin, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const body = caseSchema.parse(req.body);
  if (!body.consent) return res.status(400).json({ error: "Confirme que a clínica tem autorização por escrito do paciente para usar as fotos." });
  res.status(201).json(await prisma.modelCase.create({ data: { clinicId: clinic.id, ...body, description: body.description ?? null } }));
}));

media.patch("/library/cases/:id", requireAdmin, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const body = caseSchema.partial().parse(req.body);
  const r = await prisma.modelCase.updateMany({ where: { id: param(req.params.id), clinicId: clinic.id }, data: body });
  if (!r.count) return res.status(404).json({ error: "Caso não encontrado" });
  res.json(await prisma.modelCase.findUnique({ where: { id: param(req.params.id) } }));
}));

media.post("/library/cases/:id/image", requireAdmin, rawImage, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const slot = req.query.slot === "after" ? "after" : req.query.slot === "before" ? "before" : null;
  if (!slot) return res.status(400).json({ error: "Informe slot=before ou slot=after" });
  const found = await prisma.modelCase.findFirst({ where: { id: param(req.params.id), clinicId: clinic.id } });
  if (!found) return res.status(404).json({ error: "Caso não encontrado" });
  const { data, mimeType } = readImage(req);
  const img = await prisma.image.create({ data: { clinicId: clinic.id, scope: "clinica", kind: slot === "before" ? "antes" : "depois", mimeType, size: data.length, data }, select: { id: true } });
  const old = slot === "before" ? found.beforeImageId : found.afterImageId;
  const updated = await prisma.modelCase.update({ where: { id: found.id }, data: slot === "before" ? { beforeImageId: img.id } : { afterImageId: img.id } });
  if (old) await prisma.image.deleteMany({ where: { id: old, clinicId: clinic.id } });
  res.status(201).json(updated);
}));

media.delete("/library/cases/:id", requireAdmin, h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const found = await prisma.modelCase.findFirst({ where: { id: param(req.params.id), clinicId: clinic.id } });
  if (!found) return res.status(404).json({ error: "Caso não encontrado" });
  await prisma.modelCase.delete({ where: { id: found.id } });
  await prisma.image.deleteMany({ where: { clinicId: clinic.id, id: { in: [found.beforeImageId, found.afterImageId].filter((x): x is string => !!x) } } });
  res.json({ deleted: true });
}));

// ── Padrão da apresentação (o que entra em cada modo) ────────────────────────
const togglesSchema = z.object(Object.fromEntries(OPTION_KEYS.map((k) => [k, z.boolean()])) as Record<(typeof OPTION_KEYS)[number], z.ZodBoolean>);

media.get("/presentation/defaults", h(async (_req, res) => {
  const clinic = await getDefaultClinic();
  res.json({ defaults: clinicDefaults(clinic.settings!.presentationDefaults), recommended: RECOMMENDED });
}));

media.put("/presentation/defaults", h(async (req, res) => {
  const clinic = await getDefaultClinic();
  const body = z.object(Object.fromEntries(MODES.map((m) => [m, togglesSchema])) as Record<(typeof MODES)[number], typeof togglesSchema>).parse(req.body);
  await prisma.clinicSettings.update({ where: { clinicId: clinic.id }, data: { presentationDefaults: JSON.stringify(body) } });
  res.json({ defaults: body, recommended: RECOMMENDED });
}));
