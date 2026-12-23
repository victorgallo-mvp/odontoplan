import { useEffect, useMemo, useRef, useState } from "react";
import { CondicoesPagamento, initialConditions, paymentPayload, type CondDraft, type PaymentSim } from "../components/CondicoesPagamento";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useClinic } from "../lib/clinic";
import { ageFrom, brl, relativeDays } from "../lib/format";
import { parseTeeth, regionNote, toothFillsOf } from "../lib/teeth";
import { MODE_LABEL, OPTION_LABEL, QUICK_OPTIONS, planSections, recommend, suggestedKinds, unavailable, type DocContext } from "../lib/presentation";
import { CATEGORIES, CATEGORY_COLOR, CATEGORY_LABEL, type Category, type Dentist, type Mode, type ModelCase, type PatientImage, type PatientLite, type PlanTemplate, type Procedure, type Toggles } from "../lib/types";
import { Badge, Button, Card, Field, Input, Modal, Select, cx, useToast } from "../components/ui";
import { GenerateOptions } from "../components/GenerateOptions";
import { ImagePicker } from "../components/ImagePicker";
import { Odontograma, OdontogramaLegend, ToothPicker } from "../components/Odontograma";

type Similar =
  | { enough: false; decided: number; needed: number }
  | { enough: true; basis: string; exact: boolean; decided: number; accepted: number; lost: number; noResponse: number; rate: number; avgDiscountPct: number | null; avgTicket: number | null; medianDaysToApprove: number | null; topPayment: { label: string; count: number; share: number } | null };

type Item = { key: string; procedureId: string; quantity: number; unitPrice: number; toothRegion: string };
type Phase = { key: string; name: string; items: Item[] };
const PHASE_SUGGESTIONS = ["Urgência e adequação", "Reabilitação", "Estética", "Manutenção"];
let seq = 0;
const nk = () => `k${++seq}`;

export default function NovoPlano() {
  const { clinic } = useClinic();
  const toast = useToast();
  const navigate = useNavigate();
  const tolerance = clinic?.settings.priceAlertTolerancePct ?? 10;

  const [procedures, setProcedures] = useState<Procedure[]>([]);
  const [dentists, setDentists] = useState<Dentist[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PatientLite[]>([]);
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [dentistId, setDentistId] = useState("");
  const [title, setTitle] = useState("Plano de tratamento");
  const [phases, setPhases] = useState<Phase[]>([{ key: nk(), name: `Fase 1 — ${PHASE_SUGGESTIONS[0]}`, items: [] }]);
  const [discount, setDiscount] = useState(0);
  const [picker, setPicker] = useState<string | null>(null);
  // Condições de pagamento oferecidas; a marcada é a sugerida ao paciente
  const [conds, setConds] = useState<CondDraft[]>([]);
  const [chosenCond, setChosenCond] = useState("");
  const [sim, setSim] = useState<PaymentSim | null>(null);
  const [similar, setSimilar] = useState<Similar | null>(null);
  const [saving, setSaving] = useState(false);
  const [toothFor, setToothFor] = useState<{ phaseKey: string; itemKey: string } | null>(null);
  const [templates, setTemplates] = useState<PlanTemplate[]>([]);
  // Apresentação: imagens do paciente, queixa e (só se o dentista abrir "Personalizar") opções próprias
  const [images, setImages] = useState<PatientImage[]>([]);
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [complaint, setComplaint] = useState("");
  const [cases, setCases] = useState<ModelCase[]>([]);
  const [customize, setCustomize] = useState<{ mode: Mode; toggles: Toggles } | null>(null);
  const [custom, setCustom] = useState<Partial<Record<Mode, Toggles>>>({});
  const [advice, setAdvice] = useState<{ mode: Mode; reason: string } | null>(null);
  const [asking, setAsking] = useState(false);
  // Tipo de documento: null = segue a sugestão; vira fixo quando o dentista escolhe
  const [pickedMode, setPickedMode] = useState<Mode | null>(null);

  useEffect(() => {
    api.get<Procedure[]>("/procedures").then(setProcedures);
    api.get<Dentist[]>("/dentists").then((d) => {
      setDentists(d);
      setDentistId((cur) => cur || d[0]?.id || "");
    });
    api.get<PlanTemplate[]>("/plan-templates").then(setTemplates).catch(() => {});
    api.get<{ cases: ModelCase[] }>("/library/cases").then((r) => setCases(r.cases)).catch(() => {});
  }, []);

  // Imagens já guardadas do paciente: aparecem para escolher, mas não entram sozinhas
  useEffect(() => {
    setImages([]);
    setImageIds([]);
    if (!patient) return;
    api.get<PatientImage[]>(`/patients/${patient.id}/images`).then(setImages).catch(() => {});
  }, [patient]);

  // Busca de paciente (debounce)
  useEffect(() => {
    if (patient) return;
    const t = setTimeout(() => {
      api.get<PatientLite[]>(`/patients?q=${encodeURIComponent(query)}`).then(setResults);
    }, 200);
    return () => clearTimeout(t);
  }, [query, patient]);

  const procById = useMemo(() => new Map(procedures.map((p) => [p.id, p])), [procedures]);
  const subtotal = useMemo(() => phases.flatMap((p) => p.items).reduce((s, i) => s + i.unitPrice * i.quantity, 0), [phases]);
  const referenceTotal = useMemo(() => phases.flatMap((p) => p.items).reduce((s, i) => s + (procById.get(i.procedureId)?.basePrice ?? 0) * i.quantity, 0), [phases, procById]);
  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  const itemCount = phases.reduce((s, p) => s + p.items.length, 0);

  useEffect(() => {
    if (!clinic || conds.length) return;
    const start = initialConditions(clinic);
    setConds(start);
    setChosenCond(start[1].key); // cartão, como sempre foi
  }, [clinic, conds.length]);

  // Casos parecidos na própria clínica (debounce): só números do histórico, sem IA
  const similarKey = useMemo(() => JSON.stringify(phases.flatMap((p) => p.items).map((i) => [i.procedureId, i.quantity, i.unitPrice])), [phases]);
  useEffect(() => {
    const items = phases.flatMap((p) => p.items).map((i) => ({ name: procById.get(i.procedureId)?.name ?? "", total: i.unitPrice * i.quantity })).filter((i) => i.name);
    if (!items.length) return setSimilar(null);
    let alive = true;
    const t = setTimeout(() => {
      api.post<Similar>("/insights/similar", { total, items }).then((r) => alive && setSimilar(r)).catch(() => {});
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [similarKey, total, procById]);

  // Odontograma de cada fase: dentes dos itens daquela fase, coloridos pelo tipo de tratamento
  const categoryOf = (it: Item): Category => procById.get(it.procedureId)?.category ?? "clinico";
  const byCategory = useMemo(() => {
    const sums: Record<Category, number> = { clinico: 0, funcional: 0, estetico: 0 };
    for (const it of phases.flatMap((p) => p.items)) sums[procById.get(it.procedureId)?.category ?? "clinico"] += it.unitPrice * it.quantity;
    return sums;
  }, [phases, procById]);
  const toothItem = toothFor ? phases.find((p) => p.key === toothFor.phaseKey)?.items.find((i) => i.key === toothFor.itemKey) : undefined;

  function applyTemplate(id: string) {
    const tpl = templates.find((t) => t.id === id);
    if (!tpl) return;
    if (itemCount > 0 && !window.confirm(`Substituir as fases atuais pelo modelo "${tpl.name}"?`)) return;
    const next = tpl.phases
      .map((ph) => ({
        key: nk(),
        name: ph.name,
        items: ph.items.filter((i) => procById.has(i.procedureId)).map((i) => ({ key: nk(), procedureId: i.procedureId, quantity: i.quantity, unitPrice: procById.get(i.procedureId)!.basePrice, toothRegion: "" })),
      }))
      .filter((ph) => ph.items.length);
    if (!next.length) return toast("Os serviços deste modelo não estão mais ativos", "error");
    setPhases(next);
    if (title === "Plano de tratamento") setTitle(tpl.name);
    toast(`Modelo "${tpl.name}" aplicado com os valores atuais da tabela`);
  }

  async function saveAsTemplate() {
    const filled = phases.filter((p) => p.items.length);
    if (!filled.length) return toast("Adicione procedimentos antes de salvar um modelo", "error");
    const name = window.prompt("Nome do modelo de plano:", title)?.trim();
    if (!name) return;
    try {
      const tpl = await api.post<PlanTemplate>("/plan-templates", { name, phases: filled.map((p) => ({ name: p.name, items: p.items.map((i) => ({ procedureId: i.procedureId, quantity: i.quantity })) })) });
      setTemplates((ts) => [...ts, tpl].sort((a, b) => a.name.localeCompare(b.name)));
      toast(`Modelo "${name}" salvo. Gerencie em Configurações.`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  function updatePhase(key: string, fn: (p: Phase) => Phase) {
    setPhases((ps) => ps.map((p) => (p.key === key ? fn(p) : p)));
  }
  function addItem(phaseKey: string, proc: Procedure) {
    updatePhase(phaseKey, (p) => ({ ...p, items: [...p.items, { key: nk(), procedureId: proc.id, quantity: 1, unitPrice: proc.basePrice, toothRegion: "" }] }));
    setPicker(null);
  }
  function updateItem(phaseKey: string, itemKey: string, patch: Partial<Item>) {
    updatePhase(phaseKey, (p) => ({ ...p, items: p.items.map((i) => (i.key === itemKey ? { ...i, ...patch } : i)) }));
  }
  function removeItem(phaseKey: string, itemKey: string) {
    updatePhase(phaseKey, (p) => ({ ...p, items: p.items.filter((i) => i.key !== itemKey) }));
  }
  function addPhase() {
    const n = phases.length + 1;
    setPhases((ps) => [...ps, { key: nk(), name: `Fase ${n} — ${PHASE_SUGGESTIONS[Math.min(n - 1, PHASE_SUGGESTIONS.length - 1)]}`, items: [] }]);
  }

  const groups = useMemo(() => phases.flatMap((p) => p.items.map((i) => procById.get(i.procedureId)?.group ?? "outro")), [phases, procById]);
  const suggested = useMemo(() => suggestedKinds(groups), [groups]);
  const docCtx: DocContext = {
    phases: phases.filter((p) => p.items.length),
    images: images.filter((i) => imageIds.includes(i.id)),
    modelCases: cases.filter((c) => c.active && c.consent && (c.beforeImageId || c.afterImageId) && groups.includes(c.treatment)).length,
    hasComplaint: !!complaint.trim(),
  };

  // Sugestão automática (regras, instantânea); a da IA, quando pedida, tem precedência.
  const allItems = phases.flatMap((p) => p.items);
  const auto = recommend({
    total,
    groups,
    phases: phases.filter((p) => p.items.length).length,
    items: itemCount,
    suggestedMissing: suggested.filter((k) => !images.some((i) => imageIds.includes(i.id) && i.kind === k)),
    needsTeeth: allItems.some((i) => ["implante", "restauracao", "endodontia", "exodontia", "protese"].includes(procById.get(i.procedureId)?.group ?? "")) && !allItems.some((i) => parseTeeth(i.toothRegion).length > 0),
  });
  const suggestion = advice ?? auto;
  const docMode: Mode = pickedMode ?? suggestion?.mode ?? "completo";
  const effective = (m: Mode): Toggles => custom[m] ?? clinic!.presentation.defaults[m];
  // Opções rápidas valem para os dois documentos.
  function setQuick(key: keyof Toggles, value: boolean) {
    if (!clinic) return;
    setCustom({ rapido: { ...effective("rapido"), [key]: value }, completo: { ...effective("completo"), [key]: value } });
  }

  async function askAi() {
    if (!clinic) return;
    setAsking(true);
    try {
      const r = await api.post<{ mode: Mode; toggles: Partial<Toggles>; reason: string }>("/presentation/suggest", {
        procedures: allItems.map((i) => ({ name: procById.get(i.procedureId)?.name ?? "Procedimento", quantity: i.quantity })),
        total,
        phases: Math.max(1, phases.filter((p) => p.items.length).length),
        hasMarkedTeeth: allItems.some((i) => parseTeeth(i.toothRegion).length > 0),
        hasComplaint: !!complaint.trim(),
        imageKinds: images.filter((i) => imageIds.includes(i.id)).map((i) => i.kind),
        modelCases: docCtx.modelCases,
      });
      setCustom((c) => ({ ...c, [r.mode]: { ...(c[r.mode] ?? clinic.presentation.defaults[r.mode]), ...r.toggles } }));
      setPickedMode(null);
      setAdvice({ mode: r.mode, reason: r.reason || "sugestão da IA aplicada às opções" });
      toast("Sugestão da IA aplicada. Confira as opções antes de gerar.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Não foi possível pedir a sugestão", "error");
    } finally {
      setAsking(false);
    }
  }

  async function generate(mode: Mode) {
    if (!patient) return toast("Selecione um paciente", "error");
    if (itemCount === 0) return toast("Adicione ao menos um procedimento", "error");
    const payment = paymentPayload(conds, chosenCond, sim);
    if (!payment) return toast("Confira as condições de pagamento: a sugerida precisa estar válida", "error");
    setSaving(true);
    try {
      const res = await api.post<{ id: string; textsSource: "ai" | "fallback" }>("/proposals", {
        patientId: patient.id,
        dentistId,
        title,
        phases: phases.filter((p) => p.items.length).map((p) => ({ name: p.name, items: p.items.map((i) => ({ procedureId: i.procedureId, quantity: i.quantity, unitPrice: i.unitPrice, toothRegion: i.toothRegion || null })) })),
        discount,
        ...payment,
        mode,
        // sem "Personalizar", vale o padrão da clínica para o modo; as imagens escolhidas vão sempre
        options: { ...(custom[mode] ?? {}), imageIds },
        chiefComplaint: complaint.trim() || null,
      });
      setCustomize(null);
      toast(`${MODE_LABEL[mode]} gerado. Revise os textos antes de apresentar.`);
      navigate(`/propostas/${res.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-5 pb-28 sm:px-8 sm:py-8 lg:pb-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Novo plano de tratamento</h1>
        <p className="mt-1 text-sm text-ink-2">Quatro passos: paciente e documento, tratamento, pagamento e apresentação. Tudo já vem preenchido com o padrão da clínica.</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Card title={<Step n={1}>Paciente e documento</Step>}>
            <div className="grid gap-4 md:grid-cols-[1fr_260px]">
              <div className="relative">
                <Field label="Paciente">
                  {patient ? (
                    <div className="flex items-center justify-between rounded-lg border border-brand/40 bg-brand-soft/50 px-3 py-2">
                      <div>
                        <div className="text-sm font-medium">{patient.name}</div>
                        <div className="text-xs text-ink-2">
                          {[ageFrom(patient.birthDate) !== null ? `${ageFrom(patient.birthDate)} anos` : null, patient.city, patient.phone, patient.lastVisitAt ? `última consulta ${relativeDays(patient.lastVisitAt)}` : "sem consultas"].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => { setPatient(null); setQuery(""); }}>
                        Trocar
                      </Button>
                    </div>
                  ) : (
                    <Input autoFocus placeholder="Buscar por nome ou telefone…" value={query} onChange={(e) => setQuery(e.target.value)} />
                  )}
                </Field>
                {!patient && query.trim().length >= 1 && results.length > 0 && (
                  <ul className="card absolute z-20 mt-1 max-h-72 w-full overflow-y-auto p-1">
                    {results.map((r) => (
                      <li key={r.id}>
                        <button onClick={() => setPatient(r)} className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-paper">
                          <span>
                            {r.name}
                            <span className="ml-2 text-xs text-mute">{[ageFrom(r.birthDate) !== null ? `${ageFrom(r.birthDate)} anos` : null, r.city].filter(Boolean).join(" · ")}</span>
                          </span>
                          <span className="text-xs text-mute">{r.lastVisitAt ? relativeDays(r.lastVisitAt) : "sem consultas"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Field label="Dentista responsável">
                <Select value={dentistId} onChange={(e) => setDentistId(e.target.value)}>
                  {dentists.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-[1fr_260px]">
              <Field label="Título do plano">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Começar de um modelo" hint={templates.length === 0 ? "Monte um plano e use “Salvar como modelo”." : undefined}>
                <Select value="" onChange={(e) => applyTemplate(e.target.value)} disabled={templates.length === 0}>
                  <option value="">{templates.length === 0 ? "Nenhum modelo salvo" : "Escolher modelo…"}</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Queixa principal (opcional)" className="mt-4" hint="Nas palavras do paciente. Aparece no início da apresentação.">
              <Input value={complaint} onChange={(e) => setComplaint(e.target.value)} maxLength={600} placeholder="ex.: quero voltar a mastigar do lado direito e fechar o espaço da frente" />
            </Field>
            <div className="mt-4">
              <span className="mb-1.5 block text-[13px] font-medium text-ink-2">Tipo de documento</span>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Tipo de documento">
                {(["completo", "rapido"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={docMode === m}
                    onClick={() => setPickedMode(m)}
                    className={cx("rounded-lg border p-3 text-left transition-colors", docMode === m ? "border-brand bg-brand-soft/60" : "border-line hover:border-line-2")}
                  >
                    <span className="flex items-center gap-2">
                      <span className={cx("h-4 w-4 shrink-0 rounded-full border", docMode === m ? "border-brand bg-brand" : "border-line-2")} />
                      <span className="text-sm font-medium">{MODE_LABEL[m]}</span>
                      {suggestion?.mode === m && <Badge tone="brand">sugerido</Badge>}
                    </span>
                    <span className="mt-1 block text-xs text-ink-2">{m === "completo" ? "Apresentação didática: explicações, imagens, odontograma e cronograma." : "Uma página com procedimentos, valores e condições."}</span>
                  </button>
                ))}
              </div>
              {suggestion && (
                <p className="mt-2 text-xs text-mute">
                  {advice ? "Sugestão da IA" : "Sugestão"}: {MODE_LABEL[suggestion.mode].toLowerCase()} ({suggestion.reason}).{" "}
                  {pickedMode && pickedMode !== suggestion.mode ? (
                    <button type="button" onClick={() => setPickedMode(null)} className="font-medium text-brand hover:underline">
                      Usar a sugestão
                    </button>
                  ) : (
                    !pickedMode && "Acompanha os procedimentos que você adicionar."
                  )}
                </p>
              )}
            </div>
          </Card>

          <h2 className="!mt-7 px-1 text-[15px] font-semibold">
            <Step n={2}>Tratamento</Step>
          </h2>

          {phases.map((phase, idx) => (
            <Card
              key={phase.key}
              title={
                <input
                  value={phase.name}
                  onChange={(e) => updatePhase(phase.key, (p) => ({ ...p, name: e.target.value }))}
                  className="-mx-1 w-full rounded-md bg-transparent px-1 text-[15px] font-semibold hover:bg-paper focus:bg-paper"
                  title={phase.name}
                  aria-label={`Nome da fase ${idx + 1}`}
                />
              }
              action={
                phases.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => setPhases((ps) => ps.filter((p) => p.key !== phase.key))}>
                    Remover fase
                  </Button>
                )
              }
            >
              {phase.items.length > 0 && (
                <table className="stack w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-mute">
                      <th className="pb-2 font-medium">Procedimento</th>
                      <th className="pb-2 font-medium">Dente / região</th>
                      <th className="pb-2 font-medium">Qtd</th>
                      <th className="pb-2 font-medium">Valor unit.</th>
                      <th className="pb-2 text-right font-medium">Total</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {phase.items.map((it) => {
                      const proc = procById.get(it.procedureId);
                      const base = proc?.basePrice ?? 0;
                      const dev = base ? ((it.unitPrice - base) / base) * 100 : 0;
                      const out = Math.abs(dev) > tolerance;
                      return (
                        <tr key={it.key}>
                          <td className="full py-2 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[proc?.category ?? "clinico"] }} />
                              <span className="font-medium">{proc?.name}</span>
                            </div>
                            <div className="pl-4 text-xs text-mute">tabela {brl(base)}</div>
                          </td>
                          <td className="full py-2 pr-3" data-label="Dente / região">
                            <button
                              type="button"
                              onClick={() => setToothFor({ phaseKey: phase.key, itemKey: it.key })}
                              className={cx("flex h-9 w-40 max-md:h-11 max-md:w-full items-center gap-1.5 rounded-lg border px-2.5 text-left text-sm hover:border-brand", it.toothRegion ? "border-line-2 bg-card" : "border-dashed border-line-2 text-mute")}
                              title={it.toothRegion || "Selecionar dentes no odontograma"}
                            >
                              <span aria-hidden className="text-mute">🦷</span>
                              <span className="num truncate">{it.toothRegion || "Selecionar"}</span>
                            </button>
                          </td>
                          <td className="py-2 pr-3" data-label="Quantidade">
                            <Input type="number" min={1} max={32} value={it.quantity} onChange={(e) => updateItem(phase.key, it.key, { quantity: Math.max(1, Number(e.target.value) || 1) })} className="h-9 w-16 max-md:w-full" />
                          </td>
                          <td className="py-2 pr-3" data-label="Valor unitário (R$)">
                            <div className="flex flex-wrap items-center gap-2">
                              <Input type="number" min={0} step={10} value={it.unitPrice} onChange={(e) => updateItem(phase.key, it.key, { unitPrice: Math.max(0, Number(e.target.value) || 0) })} className={cx("num h-9 w-28 max-md:w-full", out && "border-amber bg-amber-soft/60")} />
                              {out && (
                                <Badge tone="amber">
                                  {dev > 0 ? "+" : ""}
                                  {dev.toFixed(0)}% vs tabela
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="num py-2 text-right font-medium max-md:text-left" data-label="Total do item">
                            {brl(it.unitPrice * it.quantity)}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <button onClick={() => removeItem(phase.key, it.key)} className="rounded p-1 text-mute hover:bg-rose-soft hover:text-rose max-md:px-3 max-md:py-2 max-md:text-sm max-md:text-rose" aria-label="Remover item">
                              <span className="md:hidden">Remover </span>✕
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {(() => {
                const fills = toothFillsOf(phase.items, (i) => i.toothRegion, (i) => CATEGORY_COLOR[categoryOf(i)]);
                const teeth = Object.keys(fills);
                if (teeth.length === 0) return null;
                const used = CATEGORIES.filter((c) => phase.items.some((i) => categoryOf(i) === c && parseTeeth(i.toothRegion).length > 0));
                return (
                  <div className="mt-4 rounded-lg border border-line bg-paper/50 px-4 py-3">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-ink-2">
                        Odontograma desta fase · {teeth.length} {teeth.length === 1 ? "dente" : "dentes"}
                      </span>
                      <OdontogramaLegend items={used.map((c) => ({ color: CATEGORY_COLOR[c], label: CATEGORY_LABEL[c] }))} />
                    </div>
                    <Odontograma className="mx-auto max-w-[560px]" fills={fills} showDeciduous={teeth.some((t) => Number(t) >= 51)} label={`Dentes da ${phase.name}: ${teeth.join(", ")}`} />
                  </div>
                );
              })()}
              {picker === phase.key ? (
                <ProcedurePicker procedures={procedures} onPick={(p) => addItem(phase.key, p)} onClose={() => setPicker(null)} />
              ) : (
                <Button size="sm" className={cx(phase.items.length > 0 && "mt-3")} onClick={() => setPicker(phase.key)}>
                  + Adicionar procedimento
                </Button>
              )}
            </Card>
          ))}
          {patient && (
            <Card title="Imagens do paciente (opcional)" action={imageIds.length > 0 ? <Badge tone="brand">{imageIds.length} na apresentação</Badge> : undefined}>
              <p className="-mt-2 mb-3 text-xs text-ink-2">Toque no tipo para tirar a foto ou escolher o arquivo. A panorâmica ganha página inteira no plano completo.</p>
              <ImagePicker patientId={patient.id} images={images} onImages={setImages} selected={imageIds} onSelected={setImageIds} suggested={suggested} />
            </Card>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={addPhase}>+ Nova fase</Button>
            <Button variant="ghost" onClick={() => void saveAsTemplate()} disabled={itemCount === 0}>
              Salvar como modelo
            </Button>
          </div>
        </div>

        <aside className="lg:sticky lg:top-8 lg:self-start">
          <Card title="Investimento">
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between text-ink-2">
                <dt>Valor de tabela</dt>
                <dd className="num">{brl(referenceTotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Valor praticado</dt>
                <dd className="num">{brl(subtotal)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt>Desconto adicional</dt>
                <dd>
                  <Input type="number" min={0} step={50} value={discount} onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))} className="num h-8 w-28 text-right" />
                </dd>
              </div>
              <div className="flex items-baseline justify-between border-t border-line pt-2">
                <dt className="font-semibold">Total</dt>
                <dd className="num text-xl font-semibold">{brl(total)}</dd>
              </div>
            </dl>
            {subtotal > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <div className="mb-1.5 text-xs text-mute">Por tipo de tratamento (valor praticado)</div>
                <dl className="space-y-1 text-sm">
                  {CATEGORIES.filter((c) => byCategory[c] > 0).map((c) => (
                    <div key={c} className="flex items-center justify-between">
                      <dt className="flex items-center gap-2 text-ink-2">
                        <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOR[c] }} />
                        {CATEGORY_LABEL[c]}
                      </dt>
                      <dd className="num">{brl(byCategory[c])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {referenceTotal > 0 && subtotal - discount < referenceTotal * (1 - tolerance / 100) && (
              <p className="mt-3 rounded-md bg-amber-soft px-3 py-2 text-xs text-amber">
                Total {(((referenceTotal - total) / referenceTotal) * 100).toFixed(0)}% abaixo da tabela.
              </p>
            )}
          </Card>

          <Card title={<Step n={3}>Pagamento</Step>} className="mt-4">
            <p className="mb-3 text-xs text-mute">Todas as condições abaixo aparecem na proposta; a marcada vai como sugerida. Dá para mudar depois, na negociação.</p>
            {clinic && conds.length > 0 && <CondicoesPagamento clinic={clinic} total={total} value={conds} onChange={setConds} chosen={chosenCond} onChosen={setChosenCond} onSim={setSim} />}
          </Card>

          {similar && (
            <Card title="Casos parecidos na clínica" className="mt-4">
              {similar.enough ? (
                <>
                  <div className="text-xs text-mute">
                    {similar.basis} · {similar.decided} propostas decididas
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="num text-2xl font-semibold">{Math.round(similar.rate * 100)}%</span>
                    <span className="text-sm text-ink-2">
                      aprovadas ({similar.accepted} de {similar.decided})
                    </span>
                  </div>
                  <dl className="mt-3 space-y-1.5 text-[13px]">
                    {similar.topPayment && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-2">Forma mais aceita</dt>
                        <dd className="text-right">
                          {similar.topPayment.label} <span className="num text-xs text-mute">({similar.topPayment.count} de {similar.accepted})</span>
                        </dd>
                      </div>
                    )}
                    {similar.avgDiscountPct !== null && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-2">Desconto médio de quem fechou</dt>
                        <dd className="num">{similar.avgDiscountPct.toFixed(1).replace(".", ",")}%</dd>
                      </div>
                    )}
                    {similar.medianDaysToApprove !== null && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-2">Tempo até aprovar</dt>
                        <dd className="num">{similar.medianDaysToApprove === 0 ? "no mesmo dia" : `${similar.medianDaysToApprove} dias`}</dd>
                      </div>
                    )}
                    {similar.noResponse > 0 && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-2">Ficaram sem resposta</dt>
                        <dd className="num">{similar.noResponse}</dd>
                      </div>
                    )}
                  </dl>
                  <p className="mt-3 text-xs text-mute">
                    {!similar.exact && "Poucos casos com o mesmo tratamento e valor, então a comparação foi ampliada. "}
                    {similar.decided < 20 ? "Amostra pequena: use como referência, não como regra." : "Números do histórico da própria clínica."}
                  </p>
                </>
              ) : (
                <p className="text-sm text-ink-2">
                  Ainda sem dados suficientes. A clínica tem {similar.decided} {similar.decided === 1 ? "proposta decidida" : "propostas decididas"}; a comparação aparece a partir de {similar.needed}.
                </p>
              )}
            </Card>
          )}

          {clinic && (
            <Card title={<Step n={4}>Apresentação</Step>} action={<span className="text-xs text-mute">{MODE_LABEL[docMode]}</span>} className="mt-4">
              <div className="-mt-1 space-y-1.5">
                {QUICK_OPTIONS.map((k) => {
                  const why = unavailable(k, docCtx);
                  return (
                    <label key={k} className={cx("flex items-start gap-2 text-sm", why && "text-mute")}>
                      <input type="checkbox" className="mt-0.5" checked={effective(docMode)[k] && !why} disabled={!!why} onChange={(e) => setQuick(k, e.target.checked)} />
                      <span>
                        {OPTION_LABEL[k]}
                        {k === "itemValues" && !why && <span className="block text-xs text-mute">Desligado, o paciente vê só o total.</span>}
                        {why && <span className="block text-xs text-mute">{why}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setCustomize({ mode: docMode, toggles: effective(docMode) })}>
                  Mais opções
                </Button>
                {clinic.ai.enabled && (
                  <Button size="sm" onClick={() => void askAi()} disabled={asking || itemCount === 0} title="A IA recebe só os procedimentos, o total e o que está disponível; nenhum dado do paciente">
                    {asking ? "Consultando…" : "Sugestão da IA"}
                  </Button>
                )}
                {(custom.completo || custom.rapido) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCustom({});
                      setAdvice(null);
                    }}
                  >
                    Voltar ao padrão
                  </Button>
                )}
              </div>
              {!advice && auto && auto.tips.length > 0 && <p className="mt-3 rounded-md bg-brand-soft/60 px-3 py-2 text-xs text-brand-2">Vale {auto.tips.join(" e ")}.</p>}
            </Card>
          )}

          <Button variant="primary" size="lg" className="mt-4 w-full max-lg:hidden" disabled={saving || !patient || itemCount === 0} onClick={() => void generate(docMode)}>
            {saving ? "Gerando…" : `Gerar ${MODE_LABEL[docMode].toLowerCase()}`}
            {clinic && itemCount > 0 && <span className="text-xs font-normal opacity-80">· {planSections(docMode, effective(docMode), docCtx).reduce((n, x) => n + x.pages, 0)} pág.</span>}
          </Button>
          {(!patient || itemCount === 0) && <p className="mt-2 text-center text-xs text-mute max-lg:hidden">{!patient ? "Falta escolher o paciente (passo 1)." : "Falta adicionar um procedimento (passo 2)."}</p>}
        </aside>
      </div>

      {/* Celular: total e botão de gerar sempre à mão */}
      <div className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-line bg-card/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] text-mute">Total do plano</div>
          <div className="num truncate text-lg font-semibold leading-tight">{brl(total)}</div>
        </div>
        <Button variant="primary" disabled={saving || !patient || itemCount === 0} onClick={() => void generate(docMode)}>
          {saving ? "Gerando…" : docMode === "completo" ? "Gerar plano" : "Gerar orçamento"}
        </Button>
      </div>

      {customize && clinic && (
        <Modal open onClose={() => setCustomize(null)} title="Personalizar a apresentação" width="max-w-4xl">
          <GenerateOptions
            mode={customize.mode}
            onMode={(mode) => {
              setPickedMode(mode);
              setCustomize({ mode, toggles: custom[mode] ?? clinic.presentation.defaults[mode] });
            }}
            toggles={customize.toggles}
            onToggles={(toggles) => {
              setCustomize({ ...customize, toggles });
              setCustom((c) => ({ ...c, [customize.mode]: toggles }));
            }}
            ctx={docCtx}
          />
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-xs text-mute">Depois de gerar, dá para mudar de novo em “Personalizar”, na tela da proposta.</span>
            <Button onClick={() => setCustomize(null)}>Fechar</Button>
            <Button variant="primary" disabled={saving || !patient || itemCount === 0} onClick={() => void generate(customize.mode)}>
              {saving ? "Gerando…" : `Gerar ${MODE_LABEL[customize.mode].toLowerCase()}`}
            </Button>
          </div>
        </Modal>
      )}

      {toothFor && toothItem && (
        <ToothPicker
          open
          title={`Dentes — ${procById.get(toothItem.procedureId)?.name ?? "procedimento"}`}
          initialTeeth={parseTeeth(toothItem.toothRegion)}
          initialNote={regionNote(toothItem.toothRegion)}
          onClose={() => setToothFor(null)}
          onConfirm={({ toothRegion, teeth, syncQuantity }) => {
            updateItem(toothFor.phaseKey, toothFor.itemKey, { toothRegion, ...(syncQuantity && teeth.length > 0 ? { quantity: teeth.length } : {}) });
            setToothFor(null);
          }}
        />
      )}
    </div>
  );
}

function ProcedurePicker({ procedures, onPick, onClose }: { procedures: Procedure[]; onPick: (p: Procedure) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "">("");
  const list = procedures.filter((p) => (!cat || p.category === cat) && (!q || p.name.toLowerCase().includes(q.toLowerCase()) || p.code.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="mt-3 rounded-lg border border-brand/40 bg-paper p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input autoFocus placeholder="Buscar procedimento…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 flex-1 min-w-48" onKeyDown={(e) => e.key === "Escape" && onClose()} />
        {(["", "clinico", "funcional", "estetico"] as const).map((c) => (
          <button key={c} onClick={() => setCat(c)} className={cx("rounded-full border px-3 py-1 text-xs", cat === c ? "border-ink bg-ink text-white" : "border-line-2 bg-card text-ink-2")}>
            {c === "" ? "Todos" : CATEGORY_LABEL[c]}
          </button>
        ))}
        <Button size="sm" variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </div>
      <div className="mt-2 max-h-72 overflow-y-auto rounded-md bg-card">
        {CATEGORIES.map((c) => {
          const group = list.filter((p) => p.category === c);
          if (!group.length) return null;
          return (
            <section key={c}>
              <h3 className="sticky top-0 flex items-center gap-2 border-b border-line bg-card px-3 py-1.5 text-xs font-semibold text-ink-2">
                <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOR[c] }} />
                {CATEGORY_LABEL[c]} <span className="font-normal text-mute">{group.length}</span>
              </h3>
              <ul className="divide-y divide-line">
                {group.map((p) => (
                  <li key={p.id}>
                    <button onClick={() => onPick(p)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-brand-soft/60">
                      <span className="flex items-center gap-2">
                        {p.name}
                        <span className="text-xs text-mute">{p.code}</span>
                        {!p.categoryConfirmed && <span className="text-xs text-amber">tipo a confirmar</span>}
                      </span>
                      <span className="num text-ink-2">{brl(p.basePrice)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {list.length === 0 && <div className="px-3 py-4 text-center text-xs text-mute">Nenhum procedimento encontrado.</div>}
      </div>
    </div>
  );
}

/** Título de passo: número em círculo + nome. */
function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-semibold text-white">{n}</span>
      {children}
    </span>
  );
}
