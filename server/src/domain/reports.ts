// ─────────────────────────────────────────────────────────────────────────────
// Relatório comercial: o que faz um orçamento fechar. Agregações puras sobre as
// propostas do período, sem IA. Regras:
//  • aprovada  = tem ao menos um item aceito (aceite parcial conta);
//  • perdida   = etapa "perdida" (nenhum item aceito);
//  • decidida  = aprovada ou perdida; taxa = aprovadas ÷ decididas;
//  • valores aprovados consideram só os itens aceitos, com o desconto da
//    proposta distribuído proporcionalmente.
// ─────────────────────────────────────────────────────────────────────────────
import { round2 } from "./money.js";

export interface ReportProposal {
  id: string;
  mode: string;
  hasImages: boolean;
  stage: string;
  createdAt: Date;
  presentedAt: Date | null;
  decidedAt: Date | null;
  validUntil: Date;
  referenceTotal: number;
  subtotal: number;
  total: number;
  paymentMethod: string | null;
  dentistId: string;
  dentistName: string;
  paidExternally: boolean;
  items: { name: string; total: number; decision: string; paidAt: Date | null }[];
}

export interface Slice {
  key: string;
  label: string;
  count: number;
  decided: number;
  accepted: number;
  /** aprovadas ÷ decididas; null sem nenhuma decidida */
  rate: number | null;
  /** valor total orçado */
  value: number;
  acceptedValue: number;
}

const DAY = 86_400_000;
const factor = (p: ReportProposal) => (p.subtotal > 0 ? p.total / p.subtotal : 1);
const isAccepted = (p: ReportProposal) => p.items.some((i) => i.decision === "aceito");
const isLost = (p: ReportProposal) => !isAccepted(p) && p.stage === "perdida";
const acceptedValue = (p: ReportProposal) => p.items.filter((i) => i.decision === "aceito").reduce((s, i) => s + i.total, 0) * factor(p);
export const discountPct = (p: { referenceTotal: number; total: number }) => (p.referenceTotal > 0 ? Math.max(0, ((p.referenceTotal - p.total) / p.referenceTotal) * 100) : 0);

function slice(key: string, label: string, list: ReportProposal[]): Slice {
  const accepted = list.filter(isAccepted).length;
  const decided = accepted + list.filter(isLost).length;
  return {
    key,
    label,
    count: list.length,
    decided,
    accepted,
    rate: decided ? accepted / decided : null,
    value: round2(list.reduce((s, p) => s + p.total, 0)),
    acceptedValue: round2(list.reduce((s, p) => s + acceptedValue(p), 0)),
  };
}

function groupBy<T>(list: T[], keyOf: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(keyOf(x), [...(m.get(keyOf(x)) ?? []), x]);
  return m;
}

const DISCOUNT_BANDS: { key: string; label: string; test: (pct: number) => boolean }[] = [
  { key: "sem", label: "Sem desconto", test: (p) => p < 0.5 },
  { key: "ate5", label: "Até 5%", test: (p) => p >= 0.5 && p <= 5 },
  { key: "5a15", label: "De 5% a 15%", test: (p) => p > 5 && p <= 15 },
  { key: "mais15", label: "Acima de 15%", test: (p) => p > 15 },
];
const PAYMENT_LABEL: Record<string, string> = { avista: "À vista", cartao: "Cartão", boleto: "Entrada + parcelas", nenhum: "Não informado" };
const MODE_LABEL: Record<string, string> = { rapido: "Orçamento rápido", completo: "Plano completo" };

export function buildCommercialReport(proposals: ReportProposal[], now = new Date()) {
  const accepted = proposals.filter(isAccepted);
  const presented = proposals.filter((p) => p.presentedAt || isAccepted(p) || isLost(p));
  const paid = proposals.filter((p) => p.paidExternally || p.items.some((i) => i.paidAt));
  const step = (key: string, label: string, list: ReportProposal[], value: number, previous: number | null) => ({ key, label, count: list.length, value: round2(value), rate: previous ? list.length / previous : null });
  const sum = (list: ReportProposal[]) => list.reduce((s, p) => s + p.total, 0);

  const open = proposals.filter((p) => !isAccepted(p) && !isLost(p));
  const expired = open.filter((p) => p.validUntil.getTime() < now.getTime());
  const daysToApprove = accepted.filter((p) => p.decidedAt).map((p) => Math.max(0, (p.decidedAt!.getTime() - p.createdAt.getTime()) / DAY));
  const sorted = [...daysToApprove].sort((a, b) => a - b);

  const procedures = [...groupBy(proposals.flatMap((p) => p.items.map((i) => ({ ...i, value: i.total * factor(p) }))), (i) => i.name).entries()]
    .map(([name, items]) => {
      const ok = items.filter((i) => i.decision === "aceito");
      const no = items.filter((i) => i.decision === "recusado");
      return {
        name,
        quoted: items.length,
        accepted: ok.length,
        declined: no.length,
        pending: items.length - ok.length - no.length,
        rate: ok.length + no.length ? ok.length / (ok.length + no.length) : null,
        quotedValue: round2(items.reduce((s, i) => s + i.value, 0)),
        acceptedValue: round2(ok.reduce((s, i) => s + i.value, 0)),
      };
    })
    .sort((a, b) => b.quoted - a.quoted || b.quotedValue - a.quotedValue);

  const dentists = [...groupBy(proposals, (p) => p.dentistId).entries()]
    .map(([id, list]) => {
      const s = slice(id, list[0].dentistName, list);
      return { ...s, avgTicket: s.accepted ? round2(s.acceptedValue / s.accepted) : 0, avgDiscountPct: round2(list.reduce((x, p) => x + discountPct(p), 0) / list.length) };
    })
    .sort((a, b) => b.acceptedValue - a.acceptedValue);

  return {
    totals: slice("total", "Todas", proposals),
    funnel: [
      step("gerados", "Gerados", proposals, sum(proposals), null),
      step("apresentados", "Apresentados", presented, sum(presented), proposals.length),
      step("aprovados", "Aprovados", accepted, accepted.reduce((s, p) => s + acceptedValue(p), 0), presented.length),
      step("pagos", "Pagos ou iniciados", paid, paid.reduce((s, p) => s + acceptedValue(p), 0), accepted.length),
    ],
    byMode: ["completo", "rapido"].map((m) => slice(m, MODE_LABEL[m], proposals.filter((p) => (p.mode === "rapido" ? "rapido" : "completo") === m))),
    byImages: [slice("com", "Com imagens do paciente", proposals.filter((p) => p.hasImages)), slice("sem", "Sem imagens", proposals.filter((p) => !p.hasImages))],
    byPayment: ["avista", "cartao", "boleto", "nenhum"].map((m) => slice(m, PAYMENT_LABEL[m], proposals.filter((p) => (p.paymentMethod ?? "nenhum") === m))).filter((s) => s.count > 0),
    byDiscount: DISCOUNT_BANDS.map((b) => {
      const list = proposals.filter((p) => b.test(discountPct(p)));
      return { ...slice(b.key, b.label, list), discountValue: round2(list.reduce((s, p) => s + Math.max(0, p.referenceTotal - p.total), 0)) };
    }),
    procedures,
    dentists,
    open: {
      count: open.length,
      value: round2(sum(open)),
      expiredCount: expired.length,
      expiredValue: round2(sum(expired)),
      avgDaysToApprove: daysToApprove.length ? round2(daysToApprove.reduce((s, d) => s + d, 0) / daysToApprove.length) : null,
      medianDaysToApprove: sorted.length ? round2(sorted[Math.floor((sorted.length - 1) / 2)]) : null,
    },
  };
}
