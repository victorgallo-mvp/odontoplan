import { describe, expect, it } from "vitest";
import { buildCommercialReport, similarCases, type ReportProposal, type SimilarProposal } from "./reports.js";

const now = new Date("2026-12-21T12:00:00Z");
const d = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
let n = 0;
function p(over: Partial<ReportProposal> & { items: ReportProposal["items"] }): ReportProposal {
  const subtotal = over.items.reduce((s, i) => s + i.total, 0);
  return {
    id: `p${++n}`, mode: "completo", hasImages: false, stage: "apresentada", createdAt: d(20), presentedAt: d(19), decidedAt: null, validUntil: d(-10),
    referenceTotal: subtotal, subtotal, total: subtotal, paymentMethod: "cartao", dentistId: "d1", dentistName: "Ana", paidExternally: false, ...over,
  };
}
const item = (name: string, total: number, decision = "pendente", paid = false) => ({ name, total, decision, paidAt: paid ? d(1) : null });

const data: ReportProposal[] = [
  p({ stage: "aceita", decidedAt: d(10), hasImages: true, items: [item("Implante", 3000, "aceito", true), item("Clareamento", 1000, "recusado")] }), // parcial
  p({ stage: "aceita", decidedAt: d(16), mode: "rapido", paymentMethod: "avista", items: [item("Limpeza", 300, "aceito")] }),
  p({ stage: "perdida", decidedAt: d(5), mode: "rapido", items: [item("Implante", 3000, "recusado")] }),
  p({ stage: "apresentada", validUntil: d(2), items: [item("Invisalign", 12000)] }), // aberta e vencida
  p({ stage: "planejamento", presentedAt: null, referenceTotal: 2000, subtotal: 2000, total: 1600, dentistId: "d2", dentistName: "João", items: [item("Faceta", 2000)] }), // 20% de desconto
];

describe("buildCommercialReport", () => {
  const r = buildCommercialReport(data, now);

  it("funil: gerados → apresentados → aprovados → pagos", () => {
    expect(r.funnel.map((s) => s.count)).toEqual([5, 4, 2, 1]);
    expect(r.funnel[2].value).toBe(3300); // só os itens aceitos
    expect(r.funnel[1].rate).toBeCloseTo(0.8);
  });

  it("taxa de aprovação = aprovadas ÷ decididas, e aceite parcial conta como aprovada", () => {
    expect(r.totals).toMatchObject({ count: 5, decided: 3, accepted: 2 });
    expect(r.totals.rate).toBeCloseTo(2 / 3);
  });

  it("compara modo, imagens e forma de pagamento", () => {
    expect(r.byMode.find((m) => m.key === "rapido")).toMatchObject({ count: 2, decided: 2, accepted: 1, rate: 0.5 });
    expect(r.byImages.find((m) => m.key === "com")).toMatchObject({ count: 1, accepted: 1, rate: 1 });
    expect(r.byPayment.find((m) => m.key === "avista")).toMatchObject({ count: 1, accepted: 1 });
  });

  it("faixas de desconto e valor concedido", () => {
    expect(r.byDiscount.find((b) => b.key === "mais15")).toMatchObject({ count: 1, discountValue: 400, rate: null });
    expect(r.byDiscount.find((b) => b.key === "sem")!.count).toBe(4);
  });

  it("procedimento muito orçado e pouco vendido aparece com a taxa", () => {
    const implante = r.procedures.find((x) => x.name === "Implante")!;
    expect(implante).toMatchObject({ quoted: 2, accepted: 1, declined: 1, rate: 0.5, acceptedValue: 3000 });
    expect(r.procedures.find((x) => x.name === "Invisalign")).toMatchObject({ quoted: 1, pending: 1, rate: null });
  });

  it("dinheiro parado, vencidos e tempo até aprovar", () => {
    expect(r.open).toMatchObject({ count: 2, value: 13600, expiredCount: 1, expiredValue: 12000, avgDaysToApprove: 7, medianDaysToApprove: 4 });
  });

  it("por dentista: ticket médio e desconto médio", () => {
    expect(r.dentists[0]).toMatchObject({ label: "Ana", accepted: 2, avgTicket: 1650, avgDiscountPct: 0 });
    expect(r.dentists.find((x) => x.label === "João")!.avgDiscountPct).toBe(20);
  });

  it("sem propostas não quebra", () => {
    const empty = buildCommercialReport([], now);
    expect(empty.totals.rate).toBeNull();
    expect(empty.open.avgDaysToApprove).toBeNull();
  });
});

describe("sem resposta", () => {
  const list = [
    p({ stage: "aceita", decidedAt: d(3), items: [item("Limpeza", 300, "aceito")] }),
    p({ stage: "apresentada", validUntil: d(5), items: [item("Implante", 3000)] }), // vencida há 5 dias: ainda aberta
    p({ stage: "apresentada", validUntil: d(40), items: [item("Implante", 4000)] }), // vencida há 40 dias: sem resposta
  ];
  it("vencida há mais de N dias conta como decidida e sai das abertas", () => {
    const r = buildCommercialReport(list, now, 15);
    expect(r.noResponse).toEqual({ days: 15, count: 1, value: 4000 });
    expect(r.totals.decided).toBe(2);
    expect(r.totals.rate).toBeCloseTo(0.5);
    expect(r.open.count).toBe(1);
    expect(r.open.expiredCount).toBe(1);
  });
  it("o prazo é configurável", () => {
    const r = buildCommercialReport(list, now, 3);
    expect(r.noResponse.count).toBe(2);
    expect(r.totals.rate).toBeCloseTo(1 / 3);
    expect(r.open.count).toBe(0);
  });
});

describe("similarCases", () => {
  const sp = (mainGroup: string, total: number, outcome: "ok" | "lost" | "silent" | "open", over: Partial<ReportProposal> = {}): SimilarProposal => ({
    ...p({
      stage: outcome === "ok" ? "aceita" : outcome === "lost" ? "perdida" : "apresentada",
      decidedAt: outcome === "ok" ? d(10) : null,
      validUntil: outcome === "silent" ? d(40) : d(-10),
      items: [item("x", total, outcome === "ok" ? "aceito" : outcome === "lost" ? "recusado" : "pendente")],
      ...over,
    }),
    mainGroup,
  });
  const target = { mainGroup: "implante", groupLabel: "Implante", total: 4000 };

  it("sem amostra mínima, não conclui nada", () => {
    const r = similarCases([sp("implante", 4000, "ok"), sp("implante", 4000, "open")], target, now);
    expect(r).toEqual({ enough: false, decided: 1, needed: 8 });
  });

  it("usa os casos do mesmo tratamento e valor parecido quando há amostra", () => {
    const history = [
      ...Array.from({ length: 5 }, () => sp("implante", 4500, "ok", { paymentMethod: "boleto", referenceTotal: 5000, subtotal: 5000, total: 4500 })),
      sp("implante", 3000, "ok", { paymentMethod: "avista" }),
      sp("implante", 5000, "lost"),
      sp("implante", 6000, "silent"),
      sp("implante", 20000, "lost"), // fora da faixa de valor
      sp("clareamento", 4000, "lost"),
    ];
    const r = similarCases(history, target, now);
    if (!r.enough) throw new Error("deveria ter amostra");
    expect(r.exact).toBe(true);
    expect(r.decided).toBe(8);
    expect(r.accepted).toBe(6);
    expect(r.noResponse).toBe(1);
    expect(r.rate).toBeCloseTo(0.75);
    expect(r.topPayment).toMatchObject({ method: "boleto", count: 5 });
    expect(r.avgDiscountPct).toBeCloseTo(8.33, 1); // cinco com 10% e um sem desconto
    expect(r.medianDaysToApprove).toBe(10);
  });

  it("alarga o critério quando o tratamento tem poucos casos", () => {
    const history = [sp("implante", 4000, "ok"), ...Array.from({ length: 8 }, () => sp("ortodontia", 4200, "lost"))];
    const r = similarCases(history, target, now);
    if (!r.enough) throw new Error("deveria ter amostra");
    expect(r.exact).toBe(false);
    expect(r.basis).toBe("Planos de valor parecido");
    expect(r.decided).toBe(9);
  });
});
