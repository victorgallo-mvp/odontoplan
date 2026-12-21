// ─────────────────────────────────────────────────────────────────────────────
// Grupos de tratamento reconhecidos pelo nome do procedimento. Servem para:
//  • escolher o caso modelo da clínica que entra na apresentação;
//  • sugerir quais imagens anexar;
//  • dar uma explicação em linguagem simples quando o serviço não tem a sua.
// Regras por palavra-chave, determinísticas (os nomes vêm do Clinicorp).
// ─────────────────────────────────────────────────────────────────────────────

export const TREATMENT_GROUPS = ["implante", "ortodontia", "restauracao", "endodontia", "exodontia", "periodontia", "clareamento", "estetica", "protese", "outro"] as const;
export type TreatmentGroup = (typeof TREATMENT_GROUPS)[number];

export const TREATMENT_LABEL: Record<TreatmentGroup, string> = {
  implante: "Implante",
  ortodontia: "Ortodontia / alinhadores",
  restauracao: "Restauração",
  endodontia: "Canal",
  exodontia: "Extração",
  periodontia: "Limpeza e gengiva",
  clareamento: "Clareamento",
  estetica: "Estética (facetas, lentes, harmonização)",
  protese: "Prótese / coroa",
  outro: "Outros",
};

// A ordem importa: "coroa sobre implante" é implante; "aparelho estético" é ortodontia.
const RULES: [TreatmentGroup, RegExp][] = [
  ["implante", /implant|enxerto|biomaterial|protocolo|overdenture/],
  ["ortodontia", /invisalign|alinhador|ortod|aparelho|conten[cç]/],
  ["clareamento", /clare/],
  ["estetica", /facet|lente|harmoniz|botox|toxina|preench|gengivoplast|bichec/],
  ["endodontia", /canal|endod|retratamento|pino/],
  ["exodontia", /exodon|extra[cç]|siso/],
  ["restauracao", /restaura|resina|c[aá]rie|inlay|onlay|am[aá]lgama/],
  ["protese", /coroa|pr[oó]tese|ponte|dentadura|provis/],
  ["periodontia", /limpeza|profilax|raspagem|periodon|gengiv|fl[uú]or/],
];

export function treatmentGroup(name: string): TreatmentGroup {
  const n = name.toLowerCase();
  return RULES.find(([, re]) => re.test(n))?.[0] ?? "outro";
}

const EXPLANATION: Record<TreatmentGroup, string> = {
  implante: "Colocamos um pino de titânio no osso para substituir a raiz do dente perdido. Sobre ele vai a nova coroa, fixa e com aparência natural.",
  ortodontia: "Alinhamos os dentes aos poucos para melhorar o encaixe da mordida e a aparência do sorriso.",
  restauracao: "Removemos a parte do dente danificada pela cárie e reconstruímos com material da cor do dente, devolvendo forma e função.",
  endodontia: "Tratamos o interior do dente para eliminar a inflamação ou infecção, acabar com a dor e manter o dente na boca.",
  exodontia: "Removemos o dente com anestesia local, de forma planejada, quando ele não pode ser recuperado ou prejudica os demais.",
  periodontia: "Limpeza profissional que remove placa e tártaro, protege a gengiva e previne cáries e mau hálito.",
  clareamento: "Clareamos os dentes com gel próprio, de forma segura e supervisionada, para um sorriso mais claro.",
  estetica: "Ajustamos formato, cor e proporção para deixar o sorriso mais harmonioso e natural.",
  protese: "Confeccionamos uma peça sob medida para repor ou recobrir o dente, devolvendo a mastigação e a aparência.",
  outro: "",
};

// Procedimentos que pertencem a um grupo mas pedem outro texto (a coroa sobre implante
// não é a cirurgia do implante; a contenção não alinha, mantém). Vêm antes do grupo.
const SPECIFIC: [RegExp, string][] = [
  [/conten[cç]/, "Mantém os dentes na posição correta depois do alinhamento, para o resultado durar."],
  [/enxerto|biomaterial/, "Repomos osso ou gengiva na região, preparando uma base firme para o tratamento."],
  [/coroa|pr[oó]tese|provis/, EXPLANATION.protese],
  [/bruxismo/, "Placa sob medida, usada para dormir, que protege os dentes do desgaste causado pelo apertamento."],
  [/pino/, "Reforço colocado dentro da raiz para dar sustentação à restauração ou à coroa."],
  [/botox|toxina|preench|harmoniz|bichec/, "Procedimento de harmonização feito no consultório, com resultado gradual e natural."],
];

/** Texto padrão do app para um procedimento ("" quando não há um texto seguro). */
export function defaultExplanation(name: string): string {
  const n = name.toLowerCase();
  return SPECIFIC.find(([re]) => re.test(n))?.[1] ?? EXPLANATION[treatmentGroup(name)];
}

/** Explicação para o paciente: a do serviço, se existir; senão a padrão. */
export function explanationFor(name: string, own: string | null | undefined): string {
  const mine = own?.trim();
  return mine ? mine : defaultExplanation(name);
}

export const IMAGE_KINDS = ["panoramica", "periapical", "tomografia", "sorriso", "intraoral", "escaneamento", "antes", "depois"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

const SUGGESTED: Partial<Record<TreatmentGroup, ImageKind[]>> = {
  implante: ["panoramica", "tomografia"],
  ortodontia: ["sorriso", "escaneamento"],
  restauracao: ["periapical"],
  endodontia: ["periapical"],
  exodontia: ["panoramica"],
  estetica: ["sorriso"],
  clareamento: ["sorriso"],
};

/** Imagens que vale anexar para este conjunto de procedimentos, sem repetição. */
export function suggestedImageKinds(procedureNames: string[]): ImageKind[] {
  const out: ImageKind[] = [];
  for (const g of new Set(procedureNames.map(treatmentGroup))) for (const k of SUGGESTED[g] ?? []) if (!out.includes(k)) out.push(k);
  return out;
}
