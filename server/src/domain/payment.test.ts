import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAYMENT_CONFIG,
  buildScenarios,
  cardFeeFor,
  cardScenario,
  cashScenario,
  downPaymentFromPct,
  minimumDownPayment,
  isOutOfTolerance,
  ownInstallmentScenario,
  priceDeviation,
  conditionKey,
  defaultConditions,
  parseConditions,
  scenarioOf,
} from "./payment.js";

const cfg = DEFAULT_PAYMENT_CONFIG;

describe("cashScenario", () => {
  it("aplica desconto à vista configurado", () => {
    const s = cashScenario(1000, cfg);
    expect(s.total).toBe(900);
    expect(s.installmentValue).toBe(900);
    expect(s.delta).toBe(-100);
    expect(s.clinicNet).toBe(900);
  });

  it("arredonda corretamente centavos", () => {
    const s = cashScenario(1234.56, { ...cfg, cashDiscountPct: 7.5 });
    expect(s.total).toBe(1141.97);
  });
});

describe("cardScenario", () => {
  it("repassa a taxa da maquininha: clínica recebe líquido o valor base", () => {
    const s = cardScenario(1000, 12, cfg); // 10.59%
    expect(s.total).toBe(1118.44); // 1000 / (1 - 0.1059)
    expect(s.installmentValue).toBe(93.2);
    expect(s.clinicNet).toBe(1000);
    expect(s.ratePct).toBe(10.59);
  });

  it("sem repasse, o paciente paga o valor base e a clínica absorve a taxa", () => {
    const s = cardScenario(1000, 6, { ...cfg, passCardFeeToPatient: false });
    expect(s.total).toBe(1000);
    expect(s.installmentValue).toBe(166.67);
    expect(s.clinicNet).toBe(930.1);
  });

  it("usa o maior tier <= n quando não há tier exato", () => {
    const partial = { ...cfg, cardFees: [{ installments: 1, feePct: 3 }, { installments: 6, feePct: 7 }] };
    expect(cardFeeFor(4, partial)).toBe(3);
    expect(cardFeeFor(6, partial)).toBe(7);
    expect(cardFeeFor(10, partial)).toBe(7);
  });

  it("rejeita parcelas inválidas", () => {
    expect(() => cardScenario(1000, 0, cfg)).toThrow();
  });
});

describe("ownInstallmentScenario", () => {
  it("entrada + parcelas sem juros fecham o total", () => {
    const s = ownInstallmentScenario(5000, 10, 1000, cfg);
    expect(s.downPayment).toBe(1000);
    expect(s.installmentValue).toBe(400);
    expect(s.total).toBe(5000);
    expect(s.delta).toBe(0);
  });

  it("entrada abaixo do mínimo não bloqueia, só sinaliza", () => {
    expect(ownInstallmentScenario(5000, 10, 500, cfg).belowMinDown).toBe(true);
    expect(ownInstallmentScenario(5000, 10, 1000, cfg).belowMinDown).toBe(false);
  });

  it("sem entrada: o total é dividido nas parcelas", () => {
    const s = ownInstallmentScenario(3000, 6, 0, cfg, "cheque");
    expect(s.installmentValue).toBe(500);
    expect(s.label).toBe("6x no cheque, sem entrada");
    expect(s.instrument).toBe("cheque");
  });

  it("entrada maior que o total é erro", () => {
    expect(() => ownInstallmentScenario(1000, 2, 1500, cfg)).toThrow(/maior que o total/);
  });

  it("limita número de parcelas", () => {
    expect(() => ownInstallmentScenario(5000, 11, 1000, cfg)).toThrow(/1 a 10x/);
  });
});

describe("buildScenarios", () => {
  it("devolve 3 cenários (à vista, cartão, próprio) com defaults da config", () => {
    const [cash, card, own] = buildScenarios(3500, cfg);
    expect(cash.method).toBe("avista");
    expect(card.method).toBe("cartao");
    expect(card.installments).toBe(12);
    expect(own.method).toBe("boleto");
    expect(own.installments).toBe(10);
    expect(own.downPayment).toBe(700);
    expect(own.installmentValue).toBe(280);
  });
});

describe("tolerância de preço", () => {
  it("calcula desvio e detecta fora da faixa de ±10%", () => {
    expect(priceDeviation(1100, 1000)).toBe(10);
    expect(isOutOfTolerance(1100, 1000, 10)).toBe(false);
    expect(isOutOfTolerance(1101, 1000, 10)).toBe(true);
    expect(isOutOfTolerance(850, 1000, 10)).toBe(true);
  });
});

describe("entrada mínima em % ou valor fixo", () => {
  it("em % do total (padrão)", () => {
    expect(minimumDownPayment(5000, cfg)).toBe(1000);
  });
  it("em valor fixo, limitado ao total", () => {
    const fixed = { ...cfg, minDownPaymentMode: "fixed" as const, minDownPaymentFixed: 800 };
    expect(minimumDownPayment(5000, fixed)).toBe(800);
    expect(minimumDownPayment(500, fixed)).toBe(500);
    expect(ownInstallmentScenario(5000, 4, 700, fixed).belowMinDown).toBe(true);
    expect(ownInstallmentScenario(5000, 4, 800, fixed).installmentValue).toBe(1050);
  });
  it("converte entrada informada em % para R$", () => {
    expect(downPaymentFromPct(4321, 30)).toBe(1296.3);
    expect(downPaymentFromPct(1000, 150)).toBe(1000);
  });
});

describe("cartão com entrada e sem juros até N parcelas", () => {
  it("a taxa incide só sobre a parte no cartão", () => {
    const s = cardScenario(3000, 12, cfg, 1000); // 2000 no cartão a 10,59%
    expect(s.downPayment).toBe(1000);
    expect(s.total).toBe(3236.89); // 1000 + 2000 / (1 - 0.1059)
    expect(s.installmentValue).toBe(186.41);
    expect(s.clinicNet).toBe(3000);
    expect(s.label).toBe("Entrada + cartão em 12x");
  });
  it("entrada igual ou maior que o total é erro", () => {
    expect(() => cardScenario(1000, 3, cfg, 1000)).toThrow(/menor que o total/);
  });
  it("sem juros até 3x: a clínica absorve a taxa nessas parcelas", () => {
    const free = { ...cfg, cardInterestFreeUpTo: 3 };
    const s3 = cardScenario(1000, 3, free);
    expect(s3.total).toBe(1000);
    expect(s3.delta).toBe(0);
    expect(s3.clinicNet).toBe(948.1);
    expect(cardScenario(1000, 4, free).total).toBe(1061.46);
  });
});

describe("lista de condições da proposta", () => {
  it("condições padrão reproduzem os 3 cenários", () => {
    const list = defaultConditions(3500, cfg);
    expect(list.map((c) => scenarioOf(3500, c, cfg))).toEqual(buildScenarios(3500, cfg));
  });
  it("lê JSON, descarta lixo, tira repetidas e limita a 6", () => {
    const raw = JSON.stringify([
      { method: "avista", installments: 9, downPayment: 50 },
      { method: "cartao", installments: 6, downPayment: 0 },
      { method: "cartao", installments: 6, downPayment: 0 },
      { method: "boleto", installments: 4, downPayment: 300.004, instrument: "cheque" },
      { method: "boleto", installments: 4, downPayment: 300, instrument: "fiado" },
      { method: "cripto", installments: 1 },
      null,
    ]);
    const list = parseConditions(raw);
    expect(list).toEqual([
      { method: "avista", installments: 1, downPayment: 0 },
      { method: "cartao", installments: 6, downPayment: 0 },
      { method: "boleto", installments: 4, downPayment: 300, instrument: "cheque" },
      { method: "boleto", installments: 4, downPayment: 300 },
    ]);
    expect(parseConditions("não é json")).toEqual([]);
    expect(parseConditions(Array.from({ length: 9 }, (_, i) => ({ method: "cartao", installments: i + 1 })))).toHaveLength(6);
    expect(conditionKey(list[2])).not.toBe(conditionKey(list[3]));
  });
});
