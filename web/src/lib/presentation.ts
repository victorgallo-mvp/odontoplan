// Opções da apresentação ao paciente: rótulos, grupos e a lista de seções que
// cada combinação gera (usada na prévia e para renderizar o documento).
import { parseTeeth } from "./teeth";
import type { ImageKind, Mode, OptionKey, PatientImage, Toggles } from "./types";

export const MODE_LABEL: Record<Mode, string> = { rapido: "Orçamento rápido", completo: "Plano completo" };
export const MODE_HINT: Record<Mode, string> = {
  rapido: "Uma página com procedimentos, valores e condições.",
  completo: "Apresentação didática: resumo, imagens, explicações e investimento.",
};

export const OPTION_GROUPS: { title: string; keys: OptionKey[] }[] = [
  { title: "Imagens e exames", keys: ["patientImages", "modelCases"] },
  { title: "Diagnóstico", keys: ["complaint", "odontogram"] },
  { title: "Procedimentos", keys: ["phases", "itemValues", "duration", "explanations"] },
  { title: "Apresentação e pagamento", keys: ["timeline", "payment", "validity", "signature"] },
];

export const OPTION_LABEL: Record<OptionKey, string> = {
  patientImages: "Imagens e exames do paciente",
  modelCases: "Casos da clínica (antes e depois)",
  complaint: "Queixa principal do paciente",
  odontogram: "Odontograma com os dentes marcados",
  phases: "Agrupar por fases do tratamento",
  itemValues: "Valor de cada procedimento",
  duration: "Duração estimada",
  explanations: "Explicação simples de cada procedimento",
  timeline: "Cronograma das etapas",
  payment: "Condições de pagamento",
  validity: "Validade da proposta",
  signature: "Assinatura",
};
export const OPTION_HINT: Partial<Record<OptionKey, string>> = {
  itemValues: "Desligado, o paciente vê só o total.",
  patientImages: "Panorâmica ganha página inteira; as demais entram em grade.",
};

export const KIND_LABEL: Record<ImageKind, string> = {
  panoramica: "Panorâmica",
  periapical: "Periapical",
  tomografia: "Tomografia",
  sorriso: "Foto do sorriso",
  intraoral: "Foto intraoral",
  escaneamento: "Escaneamento",
  antes: "Antes",
  depois: "Depois",
};
export const KINDS = Object.keys(KIND_LABEL) as ImageKind[];

/** O que o plano tem de fato: opção sem dado não gera seção (nem página em branco). */
export interface DocContext {
  phases: { items: { toothRegion: string | null }[] }[];
  images: Pick<PatientImage, "id" | "kind">[]; // já filtradas pelas escolhidas
  modelCases: number;
  hasComplaint: boolean;
}

/** Motivo pelo qual uma opção não tem efeito neste plano (null = disponível). */
export function unavailable(key: OptionKey, ctx: DocContext): string | null {
  if (key === "patientImages" && ctx.images.length === 0) return "nenhuma imagem selecionada";
  if (key === "modelCases" && ctx.modelCases === 0) return "sem caso modelo para estes tratamentos";
  if (key === "complaint" && !ctx.hasComplaint) return "queixa não preenchida";
  if (key === "odontogram" && !ctx.phases.some((p) => p.items.some((i) => parseTeeth(i.toothRegion).length > 0))) return "nenhum dente marcado";
  return null;
}

export const isOn = (key: OptionKey, options: Toggles, ctx: DocContext) => options[key] && unavailable(key, ctx) === null;

export interface Section {
  key: string;
  label: string;
  pages: number;
}

/** Seções do documento, na ordem em que saem, com estimativa de páginas. */
export function planSections(mode: Mode, options: Toggles, ctx: DocContext): Section[] {
  const items = ctx.phases.reduce((s, p) => s + p.items.length, 0);
  const on = (k: OptionKey) => isOn(k, options, ctx);
  const perItem = (on("explanations") ? 2 : 1) + (on("duration") && !on("explanations") ? 0.2 : 0);
  const odontograms = on("odontogram") ? (mode === "completo" && on("phases") ? ctx.phases.filter((p) => p.items.some((i) => parseTeeth(i.toothRegion).length)).length : 1) : 0;
  const rows = items * perItem + odontograms * 10 + (on("phases") ? ctx.phases.length * 3 : 0);
  const out: Section[] = [];
  const panoramic = ctx.images.filter((i) => i.kind === "panoramica").length;
  const others = ctx.images.length - panoramic;

  if (mode === "completo") {
    out.push({ key: "capa", label: "Capa e resumo", pages: 1 });
    if (on("patientImages") && panoramic) out.push({ key: "panoramica", label: panoramic > 1 ? "Panorâmicas (página inteira)" : "Panorâmica (página inteira)", pages: panoramic });
    if (on("patientImages") && others) out.push({ key: "imagens", label: "Exames e fotos", pages: Math.ceil(others / 4) });
    out.push({ key: "procedimentos", label: on("odontogram") ? "Procedimentos e odontograma" : "Procedimentos", pages: Math.max(1, Math.ceil(rows / 26)) });
    if (on("modelCases")) out.push({ key: "casos", label: "Casos da clínica", pages: 1 });
    out.push({ key: "investimento", label: on("payment") ? "Investimento e pagamento" : "Investimento", pages: 1 });
  } else {
    const extra = (on("payment") ? 7 : 0) + (on("signature") ? 4 : 0);
    out.push({ key: "orcamento", label: "Orçamento", pages: Math.max(1, Math.ceil((rows + 8 + extra) / 34)) });
    if (on("patientImages") && panoramic) out.push({ key: "panoramica", label: "Panorâmica (página inteira)", pages: panoramic });
    if (on("patientImages") && others) out.push({ key: "imagens", label: "Exames e fotos", pages: Math.ceil(others / 4) });
    if (on("modelCases")) out.push({ key: "casos", label: "Casos da clínica", pages: 1 });
  }
  return out;
}

/** Documento do paciente nunca mostra termos internos. */
const INTERNAL = /importad|clinicorp/i;
export const publicTitle = (title: string) => (INTERNAL.test(title) ? "Plano de tratamento" : title);
export const publicPhaseName = (name: string) => (INTERNAL.test(name) ? "Tratamento completo" : name);

/** Reduz a imagem no navegador antes de enviar (lado maior até 2200 px, JPEG). */
export async function prepareImage(file: File): Promise<Blob> {
  const small = file.size < 700_000 && /^image\/(jpeg|png|webp)$/.test(file.type);
  if (small) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Não foi possível ler esta imagem. Use JPEG ou PNG.");
  }
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Falha ao preparar a imagem"))), "image/jpeg", 0.86));
}

// Imagens que vale anexar conforme o grupo do procedimento (mesma regra do servidor).
const SUGGESTED: Record<string, ImageKind[]> = {
  implante: ["panoramica", "tomografia"],
  ortodontia: ["sorriso", "escaneamento"],
  restauracao: ["periapical"],
  endodontia: ["periapical"],
  exodontia: ["panoramica"],
  estetica: ["sorriso"],
  clareamento: ["sorriso"],
};
export function suggestedKinds(groups: string[]): ImageKind[] {
  const out: ImageKind[] = [];
  for (const g of new Set(groups)) for (const k of SUGGESTED[g] ?? []) if (!out.includes(k)) out.push(k);
  return out;
}

/** Opções que ficam à mão na tela do plano (as demais, em "Mais opções"). */
export const QUICK_OPTIONS: OptionKey[] = ["itemValues", "explanations", "odontogram", "modelCases", "payment"];

export interface Recommendation {
  mode: Mode;
  reason: string;
  /** o que falta para a apresentação render mais (ex.: anexar a panorâmica) */
  tips: string[];
}

const COMPLEX = new Set(["implante", "ortodontia", "estetica", "protese"]);
const COMPLEX_LABEL: Record<string, string> = { implante: "implante", ortodontia: "ortodontia", estetica: "estética", protese: "prótese" };

/** Sugestão automática, por regras: qual documento combina com este plano e o que vale acrescentar. */
export function recommend(input: { total: number; groups: string[]; phases: number; items: number; suggestedMissing: ImageKind[]; needsTeeth: boolean }): Recommendation | null {
  if (input.items === 0) return null;
  const complex = [...new Set(input.groups.filter((g) => COMPLEX.has(g)))];
  const why: string[] = [];
  if (complex.length) why.push(`tem ${complex.map((g) => COMPLEX_LABEL[g]).join(" e ")}`);
  if (input.total >= 2000) why.push("o valor passa de R$ 2.000");
  if (input.phases >= 2) why.push(`são ${input.phases} fases`);
  if (input.items >= 6) why.push(`são ${input.items} procedimentos`);
  const tips: string[] = [];
  if (input.suggestedMissing.length) tips.push(`anexar ${input.suggestedMissing.slice(0, 2).map((k) => KIND_LABEL[k].toLowerCase()).join(" e ")}`);
  if (input.needsTeeth) tips.push("marcar os dentes para o odontograma");
  return why.length ? { mode: "completo", reason: why.slice(0, 2).join(" e "), tips } : { mode: "rapido", reason: "plano simples e de valor baixo", tips: [] };
}
