import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { brl } from "../lib/format";
import type { Clinic, OwnInstrument, PaymentCondition, PaymentMethod, Scenario } from "../lib/types";
import { Input, Select, cx } from "./ui";

/** Uma condição em edição. A entrada pode ser digitada em % ou em R$; null = mínimo da clínica (direto) ou sem entrada (cartão). */
export interface CondDraft {
  key: string;
  method: PaymentMethod;
  installments: number;
  downMode: "pct" | "brl";
  downValue: number | null;
  instrument: OwnInstrument | null;
}

/** Resultado calculado pelo servidor, alinhado com as condições pela ordem de `keys`. */
export interface PaymentSim {
  keys: string[];
  conditions: PaymentCondition[];
  scenarios: (Scenario | { error: string })[];
  minDownPayment: number;
  minDownPaymentPct: number;
}

export const MAX_CONDITIONS = 6;
const INSTRUMENTS: { value: OwnInstrument | ""; label: string }[] = [
  { value: "", label: "Boleto ou Pix" },
  { value: "boleto", label: "Boleto" },
  { value: "pix", label: "Pix" },
  { value: "cheque", label: "Cheque" },
  { value: "carne", label: "Carnê" },
];
let seq = 0;
const nk = () => `c${++seq}`;
const isError = (s: Scenario | { error: string } | undefined): s is { error: string } => !!s && "error" in s;

/** Ponto de partida de um plano novo: à vista, cartão e parcelado direto com a entrada mínima. */
export function initialConditions(clinic: Clinic): CondDraft[] {
  const cardMax = Math.max(1, ...clinic.cardFeeTiers.map((t) => t.installments));
  return [
    { key: nk(), method: "avista", installments: 1, downMode: "pct", downValue: null, instrument: null },
    { key: nk(), method: "cartao", installments: Math.min(10, cardMax), downMode: "pct", downValue: null, instrument: null },
    { key: nk(), method: "boleto", installments: Math.min(6, clinic.settings.maxOwnInstallments), downMode: "pct", downValue: null, instrument: null },
  ];
}

/** Condições já gravadas numa proposta, para reabrir no editor. */
export function draftsFromScenarios(scenarios: Scenario[]): CondDraft[] {
  return scenarios.map((s) => ({ key: nk(), method: s.method, installments: s.installments, downMode: "brl", downValue: s.method === "avista" ? null : s.downPayment, instrument: s.instrument }));
}

/** A condição escolhida e a lista oferecida, no formato que a API de propostas recebe. */
export function paymentPayload(value: CondDraft[], chosen: string, sim: PaymentSim | null) {
  if (!sim || sim.keys.join() !== value.map((c) => c.key).join()) return null;
  const ok = sim.conditions.filter((_, i) => !isError(sim.scenarios[i]));
  const pick = sim.conditions[value.findIndex((c) => c.key === chosen)];
  if (!pick || !ok.includes(pick)) return null;
  return { paymentMethod: pick.method, installments: pick.installments, downPayment: pick.downPayment, paymentInstrument: pick.instrument ?? null, paymentOptions: ok };
}

export function CondicoesPagamento({
  clinic,
  total,
  value,
  onChange,
  chosen,
  onChosen,
  onSim,
}: {
  clinic: Clinic;
  total: number;
  value: CondDraft[];
  onChange: (v: CondDraft[]) => void;
  chosen: string;
  onChosen: (key: string) => void;
  onSim: (sim: PaymentSim | null) => void;
}) {
  const [sim, setSim] = useState<PaymentSim | null>(null);
  const req = useRef(0);
  const s = clinic.settings;
  const cardMax = Math.max(1, ...clinic.cardFeeTiers.map((t) => t.installments));

  // Cálculo sempre no servidor (mesmas regras da proposta), com debounce
  useEffect(() => {
    const id = ++req.current;
    const t = setTimeout(() => {
      api
        .post<Omit<PaymentSim, "keys">>("/payment/scenarios", {
          total,
          conditions: value.map((c) => ({
            method: c.method,
            installments: c.installments,
            ...(c.method === "avista" || c.downValue === null ? {} : c.downMode === "pct" ? { downPaymentPct: Math.min(100, c.downValue) } : { downPayment: c.downValue }),
            ...(c.method === "boleto" && c.instrument ? { instrument: c.instrument } : {}),
          })),
        })
        .then((r) => {
          if (id !== req.current) return;
          const next = { ...r, keys: value.map((c) => c.key) };
          setSim(next);
          onSim(next);
        })
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [total, value, onSim]);

  const patch = (key: string, p: Partial<CondDraft>) => onChange(value.map((c) => (c.key === key ? { ...c, ...p } : c)));
  function remove(key: string) {
    const rest = value.filter((c) => c.key !== key);
    onChange(rest);
    if (chosen === key && rest[0]) onChosen(rest[0].key);
  }
  function add(method: PaymentMethod) {
    const used = value.filter((c) => c.method === method).map((c) => c.installments);
    const limit = method === "cartao" ? cardMax : s.maxOwnInstallments;
    const installments = method === "avista" ? 1 : ([6, 3, 10, 12, 4, 2, 8, 5, 1].find((n) => n <= limit && !used.includes(n)) ?? 1);
    onChange([...value, { key: nk(), method, installments, downMode: "pct", downValue: null, instrument: null }]);
  }
  function switchMode(c: CondDraft, i: number, mode: "pct" | "brl") {
    if (mode === c.downMode) return;
    const down = sim?.keys[i] === c.key ? sim.conditions[i]?.downPayment : undefined;
    // converte o que estava digitado para a nova unidade
    patch(c.key, { downMode: mode, downValue: c.downValue === null || down === undefined ? null : mode === "pct" ? (total > 0 ? Math.round((down / total) * 1000) / 10 : null) : down });
  }

  return (
    <div>
      <div className="space-y-2">
        {value.map((c, i) => {
          const selected = c.key === chosen;
          const raw = sim?.keys[i] === c.key ? sim.scenarios[i] : undefined;
          const sc = raw && !isError(raw) ? raw : undefined;
          const down = sc?.downPayment ?? 0;
          return (
            <div key={c.key} className={cx("rounded-lg border transition-colors", selected ? "border-brand bg-brand-soft/60" : "border-line")}>
              <div className="flex items-start">
                <button type="button" onClick={() => onChosen(c.key)} aria-pressed={selected} className="min-w-0 flex-1 p-3 text-left">
                  <div className="flex items-center gap-2">
                    <span className={cx("h-4 w-4 shrink-0 rounded-full border", selected ? "border-brand bg-brand" : "border-line-2")} />
                    <span className="text-sm font-medium">{sc?.label ?? (c.method === "avista" ? "À vista (Pix/dinheiro)" : c.method === "cartao" ? "Cartão" : "Parcelado direto")}</span>
                    {selected && <span className="text-[11px] font-medium text-brand">sugerida</span>}
                  </div>
                  {sc && (
                    <>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="num text-lg font-semibold">{sc.installments > 1 ? `${sc.installments}× ${brl(sc.installmentValue)}` : brl(sc.total - down)}</span>
                        <span className="num shrink-0 text-xs text-ink-2">total {brl(sc.total)}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-mute">
                        {down > 0 && <span className="num font-medium text-ink-2">entrada {brl(down)} · </span>}
                        {sc.method === "avista" && `${Math.abs(sc.ratePct)}% de desconto`}
                        {sc.method === "cartao" && `${sc.delta > 0 ? `taxa ${String(sc.ratePct).replace(".", ",")}% repassada` : "sem acréscimo para o paciente"} · clínica recebe ${brl(sc.clinicNet)}`}
                        {sc.method === "boleto" && "sem juros"}
                      </div>
                    </>
                  )}
                  {isError(raw) && <div className="mt-1 text-xs text-rose">{raw.error}</div>}
                </button>
                {value.length > 1 && (
                  <button type="button" onClick={() => remove(c.key)} aria-label={`Remover: ${sc?.label ?? "condição"}`} title="Remover esta condição" className="px-3 py-2.5 text-lg leading-none text-mute hover:text-rose">
                    ×
                  </button>
                )}
              </div>

              {c.method !== "avista" && (
                <div className="grid grid-cols-2 gap-2 px-3 pb-3">
                  {c.method === "boleto" && (
                    <label className="text-[11px] text-mute">
                      Forma
                      <Select value={c.instrument ?? ""} onChange={(e) => patch(c.key, { instrument: (e.target.value || null) as OwnInstrument | null })} className="mt-0.5 h-9 text-[13px]">
                        {INSTRUMENTS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                  <label className="text-[11px] text-mute">
                    Parcelas
                    <Select value={c.installments} onChange={(e) => patch(c.key, { installments: Number(e.target.value) })} className="mt-0.5 h-9 text-[13px]">
                      {c.method === "cartao"
                        ? clinic.cardFeeTiers.map((t) => (
                            <option key={t.installments} value={t.installments}>
                              {t.installments}× · {s.passCardFeeToPatient && t.installments > s.cardInterestFreeUpTo ? `${String(t.feePct).replace(".", ",")}%` : "sem juros"}
                            </option>
                          ))
                        : Array.from({ length: Math.max(s.maxOwnInstallments, c.installments) }, (_, k) => k + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}×
                            </option>
                          ))}
                    </Select>
                  </label>
                  <div className={cx("text-[11px] text-mute", c.method === "boleto" && "col-span-2")}>
                    <label htmlFor={`down-${c.key}`}>Entrada</label>
                    <div className="mt-0.5 flex gap-1">
                      <Input
                        id={`down-${c.key}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={c.downMode === "pct" ? 100 : undefined}
                        step={c.downMode === "pct" ? 5 : 50}
                        value={c.downValue ?? ""}
                        placeholder={c.method === "cartao" ? "0" : c.downMode === "pct" ? `mín. ${sim?.minDownPaymentPct ?? s.minDownPaymentPct}%` : `mín. ${brl(sim?.minDownPayment ?? 0)}`}
                        onChange={(e) => patch(c.key, { downValue: e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0) })}
                        className="num h-9 min-w-0 text-[13px]"
                      />
                      <div className="flex shrink-0 overflow-hidden rounded-md border border-line-2 text-xs" role="group" aria-label="Unidade da entrada">
                        {(["pct", "brl"] as const).map((m) => (
                          <button key={m} type="button" onClick={() => switchMode(c, i, m)} aria-pressed={c.downMode === m} className={cx("px-2 font-medium", c.downMode === m ? "bg-ink text-white" : "bg-card text-ink-2 hover:bg-paper")}>
                            {m === "pct" ? "%" : "R$"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  {sc?.belowMinDown && <p className="col-span-2 rounded-md bg-amber-soft px-2 py-1 text-[11px] text-amber">Entrada abaixo do mínimo da clínica ({brl(sim?.minDownPayment ?? 0)}). Pode seguir, se for o combinado.</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {value.length < MAX_CONDITIONS && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-mute">Adicionar:</span>
          {!value.some((c) => c.method === "avista") && (
            <button type="button" onClick={() => add("avista")} className="rounded-md border border-line-2 px-2.5 py-1 font-medium text-ink-2 hover:bg-paper">
              + À vista
            </button>
          )}
          <button type="button" onClick={() => add("cartao")} className="rounded-md border border-line-2 px-2.5 py-1 font-medium text-ink-2 hover:bg-paper">
            + Cartão
          </button>
          <button type="button" onClick={() => add("boleto")} className="rounded-md border border-line-2 px-2.5 py-1 font-medium text-ink-2 hover:bg-paper">
            + Parcelado direto
          </button>
        </div>
      )}
    </div>
  );
}
