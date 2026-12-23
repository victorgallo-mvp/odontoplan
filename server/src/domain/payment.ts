// ─────────────────────────────────────────────────────────────────────────────
// Simulador de pagamento — 100% determinístico. Nunca passa por IA.
// ─────────────────────────────────────────────────────────────────────────────
import { round2 } from "./money.js";
import type { PaymentMethod } from "./types.js";

export interface CardFeeTier {
  installments: number;
  feePct: number; // taxa da maquininha, em %
}

export interface PaymentConfig {
  cashDiscountPct: number; // desconto à vista (pix/dinheiro), em %
  passCardFeeToPatient: boolean; // repassa taxa da maquininha ao paciente?
  minDownPaymentPct: number; // entrada mínima no parcelamento próprio, em %
  /** "pct" (default) usa minDownPaymentPct; "fixed" usa minDownPaymentFixed em R$. */
  minDownPaymentMode?: "pct" | "fixed";
  minDownPaymentFixed?: number;
  maxOwnInstallments: number; // máx. de parcelas no boleto/pix próprio
  /** Cartão sem acréscimo até N parcelas, mesmo com o repasse ligado (0 = nunca). */
  cardInterestFreeUpTo?: number;
  cardFees: CardFeeTier[];
}

/** Como as parcelas diretas com a clínica são cobradas. */
export const OWN_INSTRUMENTS = ["boleto", "pix", "cheque", "carne"] as const;
export type OwnInstrument = (typeof OWN_INSTRUMENTS)[number];
export const INSTRUMENT_LABEL: Record<OwnInstrument, string> = { boleto: "boleto", pix: "Pix", cheque: "cheque", carne: "carnê" };
export const isInstrument = (v: unknown): v is OwnInstrument => OWN_INSTRUMENTS.includes(v as OwnInstrument);

/**
 * Uma condição oferecida ao paciente. "boleto" é o parcelamento direto com a
 * clínica (o instrumento diz se é boleto, Pix, cheque ou carnê). A entrada vale
 * para o cartão e para o parcelamento direto.
 */
export interface PaymentCondition {
  method: PaymentMethod;
  installments: number;
  downPayment: number;
  instrument?: OwnInstrument | null;
}
export const MAX_CONDITIONS = 6;

export interface PaymentScenario {
  method: PaymentMethod;
  label: string;
  installments: number;
  /** Entrada em R$ (cartão ou parcelamento direto). */
  downPayment: number;
  /** Instrumento das parcelas diretas (null no à vista e no cartão, e em propostas antigas). */
  instrument: OwnInstrument | null;
  /** Entrada abaixo do mínimo configurado pela clínica (aviso, não bloqueio). */
  belowMinDown: boolean;
  /** Valor de cada parcela (sem a entrada). */
  installmentValue: number;
  /** Valor total que o paciente paga. */
  total: number;
  /** Diferença em relação ao valor base da proposta (negativo = desconto). */
  delta: number;
  /** Taxa aplicada (cartão) ou desconto (à vista), em %. */
  ratePct: number;
  /** Quanto a clínica efetivamente recebe (líquido da maquininha). */
  clinicNet: number;
}

export const DEFAULT_CARD_FEES: CardFeeTier[] = [
  { installments: 1, feePct: 3.19 },
  { installments: 2, feePct: 4.59 },
  { installments: 3, feePct: 5.19 },
  { installments: 4, feePct: 5.79 },
  { installments: 5, feePct: 6.39 },
  { installments: 6, feePct: 6.99 },
  { installments: 7, feePct: 7.59 },
  { installments: 8, feePct: 8.19 },
  { installments: 9, feePct: 8.79 },
  { installments: 10, feePct: 9.39 },
  { installments: 11, feePct: 9.99 },
  { installments: 12, feePct: 10.59 },
];

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  cashDiscountPct: 10,
  passCardFeeToPatient: true,
  minDownPaymentPct: 20,
  maxOwnInstallments: 10,
  cardFees: DEFAULT_CARD_FEES,
};

export function cardFeeFor(installments: number, cfg: PaymentConfig): number {
  if (installments < 1) throw new Error("installments deve ser >= 1");
  const sorted = [...cfg.cardFees].sort((a, b) => a.installments - b.installments);
  const exact = sorted.find((t) => t.installments === installments);
  if (exact) return exact.feePct;
  // Sem tier exato: usa o maior tier <= n (tabela "até N parcelas").
  const below = sorted.filter((t) => t.installments <= installments).pop();
  if (below) return below.feePct;
  throw new Error(`Sem taxa configurada para ${installments}x`);
}

export function maxCardInstallments(cfg: PaymentConfig): number {
  return Math.max(...cfg.cardFees.map((t) => t.installments));
}

/** À vista (pix/dinheiro) com desconto configurável. */
export function cashScenario(baseTotal: number, cfg: PaymentConfig): PaymentScenario {
  const total = round2(baseTotal * (1 - cfg.cashDiscountPct / 100));
  return {
    method: "avista",
    label: "À vista (Pix/dinheiro)",
    installments: 1,
    downPayment: 0,
    instrument: null,
    belowMinDown: false,
    installmentValue: total,
    total,
    delta: round2(total - baseTotal),
    ratePct: -cfg.cashDiscountPct,
    clinicNet: total,
  };
}

/**
 * Cartão de crédito em N vezes, com entrada opcional (paga fora do cartão).
 * Se a taxa é repassada, só a parte no cartão é "grossed-up" para a clínica
 * receber o valor base líquido:  cartão = financiado / (1 - taxa).
 * Até `cardInterestFreeUpTo` parcelas a clínica absorve a taxa.
 */
export function cardScenario(baseTotal: number, installments: number, cfg: PaymentConfig, downPayment = 0): PaymentScenario {
  const feePct = cardFeeFor(installments, cfg);
  const down = round2(Math.max(0, downPayment));
  if (down > 0 && down >= baseTotal) throw new Error("A entrada precisa ser menor que o total");
  const financed = round2(baseTotal - down);
  const passes = cfg.passCardFeeToPatient && installments > (cfg.cardInterestFreeUpTo ?? 0);
  const onCard = passes ? round2(financed / (1 - feePct / 100)) : financed;
  const total = round2(down + onCard);
  return {
    method: "cartao",
    label: down > 0 ? `Entrada + cartão em ${installments}x` : `Cartão em ${installments}x`,
    installments,
    downPayment: down,
    instrument: null,
    belowMinDown: false,
    installmentValue: round2(onCard / installments),
    total,
    delta: round2(total - baseTotal),
    ratePct: feePct,
    clinicNet: round2(down + onCard * (1 - feePct / 100)),
  };
}

/**
 * Parcelamento direto com a clínica (boleto, Pix, cheque ou carnê): entrada
 * opcional + N parcelas sem juros. Entrada abaixo do mínimo da clínica não
 * bloqueia: vem sinalizada em `belowMinDown` para a tela avisar.
 */
export function ownInstallmentScenario(
  baseTotal: number,
  installments: number,
  downPayment: number,
  cfg: PaymentConfig,
  instrument: OwnInstrument | null = null,
): PaymentScenario {
  if (installments < 1 || installments > cfg.maxOwnInstallments) {
    throw new Error(`Parcelamento próprio permite de 1 a ${cfg.maxOwnInstallments}x`);
  }
  const down = round2(Math.max(0, downPayment));
  if (down > baseTotal) throw new Error("Entrada maior que o total");
  const how = instrument ? INSTRUMENT_LABEL[instrument] : "boleto/pix";
  return {
    method: "boleto",
    label: down > 0 ? `Entrada + ${installments}x no ${how}` : `${installments}x no ${how}, sem entrada`,
    installments,
    downPayment: down,
    instrument,
    belowMinDown: down + 0.005 < minimumDownPayment(baseTotal, cfg),
    installmentValue: round2((baseTotal - down) / installments),
    total: round2(baseTotal),
    delta: 0,
    ratePct: 0,
    clinicNet: round2(baseTotal),
  };
}

/** Entrada mínima em R$: % do total ou valor fixo (limitado ao total). */
export function minimumDownPayment(baseTotal: number, cfg: PaymentConfig): number {
  if (cfg.minDownPaymentMode === "fixed") return round2(Math.min(Math.max(0, cfg.minDownPaymentFixed ?? 0), baseTotal));
  return round2(baseTotal * (cfg.minDownPaymentPct / 100));
}

/** Converte uma entrada informada em % do total para R$. */
export function downPaymentFromPct(baseTotal: number, pct: number): number {
  return round2(baseTotal * (Math.min(100, Math.max(0, pct)) / 100));
}

export interface ScenarioOptions {
  cardInstallments?: number; // default: máximo configurado
  ownInstallments?: number; // default: máximo configurado
  downPayment?: number; // default: entrada mínima
}

/** Os 3 cenários padrão exibidos lado a lado na tela de plano. */
export function buildScenarios(baseTotal: number, cfg: PaymentConfig, opts: ScenarioOptions = {}): PaymentScenario[] {
  const cardN = opts.cardInstallments ?? maxCardInstallments(cfg);
  const ownN = opts.ownInstallments ?? cfg.maxOwnInstallments;
  const down = opts.downPayment ?? minimumDownPayment(baseTotal, cfg);
  return [
    cashScenario(baseTotal, cfg),
    cardScenario(baseTotal, cardN, cfg),
    ownInstallmentScenario(baseTotal, ownN, down, cfg),
  ];
}

/** Recalcula um cenário a partir da condição salva numa proposta. */
export function scenarioFromCondition(
  baseTotal: number,
  method: PaymentMethod,
  installments: number,
  downPayment: number,
  cfg: PaymentConfig,
  instrument: OwnInstrument | null = null,
): PaymentScenario {
  switch (method) {
    case "avista":
      return cashScenario(baseTotal, cfg);
    case "cartao":
      return cardScenario(baseTotal, installments, cfg, downPayment);
    case "boleto":
      return ownInstallmentScenario(baseTotal, installments, downPayment, cfg, instrument);
  }
}

export const scenarioOf = (baseTotal: number, c: PaymentCondition, cfg: PaymentConfig) =>
  scenarioFromCondition(baseTotal, c.method, c.installments, c.downPayment, cfg, c.instrument ?? null);

/** As 3 condições de partida: à vista, cartão no máximo e parcelado direto com a entrada mínima. */
export function defaultConditions(baseTotal: number, cfg: PaymentConfig): PaymentCondition[] {
  return [
    { method: "avista", installments: 1, downPayment: 0 },
    { method: "cartao", installments: maxCardInstallments(cfg), downPayment: 0 },
    { method: "boleto", installments: cfg.maxOwnInstallments, downPayment: minimumDownPayment(baseTotal, cfg) },
  ];
}

/** Identidade de uma condição (duas iguais não aparecem repetidas na proposta). */
export function conditionKey(c: PaymentCondition): string {
  if (c.method === "avista") return "avista";
  return [c.method, c.installments, round2(c.downPayment).toFixed(2), c.method === "boleto" ? (c.instrument ?? "") : ""].join(":");
}

/** Lê condições guardadas em JSON: descarta o que não reconhece, tira repetidas e limita a quantidade. */
export function parseConditions(raw: unknown): PaymentCondition[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out = new Map<string, PaymentCondition>();
  for (const x of list as Record<string, unknown>[]) {
    if (!x || typeof x !== "object") continue;
    const method = x.method;
    if (method !== "avista" && method !== "cartao" && method !== "boleto") continue;
    const n = Math.round(Number(x.installments));
    const down = Number(x.downPayment);
    const c: PaymentCondition =
      method === "avista"
        ? { method, installments: 1, downPayment: 0 }
        : { method, installments: Number.isFinite(n) && n >= 1 ? n : 1, downPayment: Number.isFinite(down) && down > 0 ? round2(down) : 0, ...(method === "boleto" && isInstrument(x.instrument) ? { instrument: x.instrument } : {}) };
    if (!out.has(conditionKey(c))) out.set(conditionKey(c), c);
    if (out.size >= MAX_CONDITIONS) break;
  }
  return [...out.values()];
}

/** Alerta visual quando o preço praticado sai da tolerância (±10% default). */
export function priceDeviation(unitPrice: number, referencePrice: number): number {
  if (referencePrice <= 0) return 0;
  return round2(((unitPrice - referencePrice) / referencePrice) * 100);
}

export function isOutOfTolerance(unitPrice: number, referencePrice: number, tolerancePct: number): boolean {
  return Math.abs(priceDeviation(unitPrice, referencePrice)) > tolerancePct;
}
