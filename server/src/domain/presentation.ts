// ─────────────────────────────────────────────────────────────────────────────
// Opções de geração da apresentação ao paciente. Cada opção liga ou desliga
// uma seção real do documento. Dois modos: orçamento rápido (1 página) e plano
// completo. A clínica salva o seu padrão; cada proposta pode ter o seu.
// ─────────────────────────────────────────────────────────────────────────────

export const MODES = ["rapido", "completo"] as const;
export type Mode = (typeof MODES)[number];

export const OPTION_KEYS = [
  "complaint", // queixa principal do paciente
  "patientImages", // imagens e exames do paciente
  "odontogram", // odontograma com os dentes marcados
  "phases", // agrupar por fases
  "itemValues", // valor de cada procedimento (false = só o total)
  "duration", // duração estimada
  "explanations", // explicação simples de cada procedimento
  "modelCases", // casos da clínica (antes e depois)
  "timeline", // cronograma das etapas
  "payment", // condições de pagamento
  "validity", // validade da proposta
  "signature", // área de assinatura
] as const;
export type OptionKey = (typeof OPTION_KEYS)[number];

export type Toggles = Record<OptionKey, boolean>;
export interface PresentationOptions extends Toggles {
  /** Imagens do paciente escolhidas para esta proposta. */
  imageIds: string[];
}
export type ClinicDefaults = Record<Mode, Toggles>;

const all = (value: boolean): Toggles => Object.fromEntries(OPTION_KEYS.map((k) => [k, value])) as Toggles;

export const RECOMMENDED: ClinicDefaults = {
  rapido: { ...all(false), itemValues: true, payment: true, validity: true },
  // duração fica desligada por padrão: o cadastro traz 60 min genéricos até a clínica ajustar
  completo: { ...all(true), duration: false },
};

export const isMode = (v: unknown): v is Mode => v === "rapido" || v === "completo";

function toggles(raw: unknown, base: Toggles): Toggles {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(OPTION_KEYS.map((k) => [k, typeof src[k] === "boolean" ? (src[k] as boolean) : base[k]])) as Toggles;
}

function parse(json: string | null | undefined): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Padrão da clínica (JSON salvo) completado com o recomendado. */
export function clinicDefaults(json: string | null | undefined): ClinicDefaults {
  const raw = (parse(json) ?? {}) as Record<string, unknown>;
  return { rapido: toggles(raw.rapido, RECOMMENDED.rapido), completo: toggles(raw.completo, RECOMMENDED.completo) };
}

/** Opções efetivas de uma proposta: as dela, sobre o padrão da clínica para o modo. */
export function resolveOptions(mode: Mode, proposalJson: string | null | undefined, defaults: ClinicDefaults): PresentationOptions {
  const raw = parse(proposalJson) as Record<string, unknown> | null;
  const ids = Array.isArray(raw?.imageIds) ? (raw!.imageIds as unknown[]).filter((x): x is string => typeof x === "string") : [];
  return { ...toggles(raw, defaults[mode]), imageIds: [...new Set(ids)] };
}

/** Documento do paciente nunca mostra termos internos ("importado", nome de outro sistema). */
const INTERNAL = /importad|clinicorp/i;
export const publicTitle = (title: string) => (INTERNAL.test(title) ? "Plano de tratamento" : title);
export const publicPhaseName = (name: string) => (INTERNAL.test(name) ? "Tratamento completo" : name);

/** Sugestão de apresentação (vinda da IA): só passa o que é válido; o resto é descartado. */
export interface PresentationAdvice {
  mode: Mode;
  toggles: Partial<Toggles>;
  reason: string;
}
export function parsePresentationAdvice(raw: unknown): PresentationAdvice | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  if (!isMode(src.mode)) return null;
  const given = src.toggles && typeof src.toggles === "object" ? (src.toggles as Record<string, unknown>) : {};
  const picked: Partial<Toggles> = {};
  for (const k of OPTION_KEYS) if (typeof given[k] === "boolean") picked[k] = given[k] as boolean;
  const reason = typeof src.reason === "string" ? src.reason.trim().replace(/\s+/g, " ").slice(0, 280) : "";
  return { mode: src.mode, toggles: picked, reason };
}
