import { describe, expect, it } from "vitest";
import { RECOMMENDED, clinicDefaults, parsePresentationAdvice, publicPhaseName, publicTitle, resolveOptions } from "./presentation.js";
import { explanationFor, suggestedImageKinds, treatmentGroup } from "./treatments.js";

describe("opções de apresentação", () => {
  it("usa o recomendado quando a clínica não salvou nada", () => {
    expect(clinicDefaults(null)).toEqual(RECOMMENDED);
    expect(clinicDefaults("isso não é json")).toEqual(RECOMMENDED);
  });

  it("orçamento rápido recomendado não tem imagens nem explicações", () => {
    const o = resolveOptions("rapido", null, RECOMMENDED);
    expect(o.patientImages).toBe(false);
    expect(o.explanations).toBe(false);
    expect(o.itemValues && o.payment && o.validity).toBe(true);
    expect(o.imageIds).toEqual([]);
  });

  it("padrão da clínica vale para o modo; a proposta sobrescreve só o que definiu", () => {
    const defaults = clinicDefaults(JSON.stringify({ completo: { timeline: false, lixo: 1 } }));
    expect(defaults.completo.timeline).toBe(false);
    expect(defaults.completo.payment).toBe(true);
    const o = resolveOptions("completo", JSON.stringify({ itemValues: false, imageIds: ["a", "a", 3] }), defaults);
    expect(o.itemValues).toBe(false);
    expect(o.timeline).toBe(false);
    expect(o.imageIds).toEqual(["a"]);
  });

  it("esconde termos internos no documento do paciente", () => {
    expect(publicTitle("Orçamento importado do Clinicorp")).toBe("Plano de tratamento");
    expect(publicTitle("Reabilitação superior")).toBe("Reabilitação superior");
    expect(publicPhaseName("Plano importado")).toBe("Tratamento completo");
  });
});

describe("sugestão da IA", () => {
  it("aceita só modo válido e chaves conhecidas com valor booleano", () => {
    const a = parsePresentationAdvice({ mode: "completo", toggles: { itemValues: false, explanations: true, inventada: true, payment: "sim" }, reason: "  Plano alto com implante:\n mostre só o total.  " });
    expect(a).toEqual({ mode: "completo", toggles: { itemValues: false, explanations: true }, reason: "Plano alto com implante: mostre só o total." });
  });
  it("descarta resposta sem modo válido ou que não é objeto", () => {
    expect(parsePresentationAdvice({ mode: "premium", toggles: {} })).toBeNull();
    expect(parsePresentationAdvice("completo")).toBeNull();
    expect(parsePresentationAdvice(null)).toBeNull();
  });
  it("sem toggles nem motivo ainda vale como recomendação de modo", () => {
    expect(parsePresentationAdvice({ mode: "rapido" })).toEqual({ mode: "rapido", toggles: {}, reason: "" });
  });
});

describe("grupos de tratamento", () => {
  it("classifica pelo nome, com a ordem certa nos casos ambíguos", () => {
    expect(treatmentGroup("Coroa em Zircônia sobre Implante")).toBe("implante");
    expect(treatmentGroup("Aparelho Ortodôntico Fixo (Estético)")).toBe("ortodontia");
    expect(treatmentGroup("Ortodontia com Invisalign")).toBe("ortodontia");
    expect(treatmentGroup("Restauração com remoção de amálgama")).toBe("restauracao");
    expect(treatmentGroup("Canal Pré-Molar")).toBe("endodontia");
    expect(treatmentGroup("Exodontia de Terceiro Molar (Siso Inferior)")).toBe("exodontia");
    expect(treatmentGroup("Limpeza (Adulto)")).toBe("periodontia");
    expect(treatmentGroup("Consulta")).toBe("outro");
  });

  it("explicação própria tem precedência; sem grupo conhecido não inventa texto", () => {
    expect(explanationFor("Implante dentário", "  Texto da clínica. ")).toBe("Texto da clínica.");
    expect(explanationFor("Implante dentário", null)).toMatch(/titânio/);
    expect(explanationFor("Consulta", "")).toBe("");
    // mesmo grupo, texto diferente: coroa sobre implante não é a cirurgia; contenção não alinha
    expect(explanationFor("Coroa em Zircônia sobre Implante", null)).toMatch(/peça sob medida/);
    expect(explanationFor("Alinhador Passivo (Contenção)", null)).toMatch(/Mantém os dentes/);
    expect(explanationFor("Biomaterial Cerabone (Enxerto)", null)).not.toMatch(/titânio/);
  });

  it("sugere imagens conforme os procedimentos, sem repetir", () => {
    expect(suggestedImageKinds(["Implante dentário", "Restauração por cárie", "Restauração por cárie", "Ortodontia com Invisalign"])).toEqual(["panoramica", "tomografia", "periapical", "sorriso", "escaneamento"]);
    expect(suggestedImageKinds(["Profilaxia"])).toEqual([]);
  });
});
