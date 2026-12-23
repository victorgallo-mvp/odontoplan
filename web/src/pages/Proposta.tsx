import { useCallback, useEffect, useState } from "react";
import { CondicoesPagamento, draftsFromScenarios, paymentPayload, type CondDraft, type PaymentSim } from "../components/CondicoesPagamento";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useClinic } from "../lib/clinic";
import { brl, dateLong, phaseTitle } from "../lib/format";
import { MODE_LABEL, type DocContext } from "../lib/presentation";
import { STAGES, STAGE_LABEL, type Mode, type PatientImage, type Proposal, type Scenario, type Stage, type Toggles } from "../lib/types";
import { Badge, Button, Modal, Select, Spinner, cx, useToast } from "../components/ui";
import { PlanoAcao } from "../components/PlanoAcao";
import { PropostaDoc, type Draft } from "../components/PropostaDoc";
import { GenerateOptions } from "../components/GenerateOptions";
import { ImagePicker } from "../components/ImagePicker";

export default function Proposta() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [p, setP] = useState<Proposal | null>(null);
  const { clinic } = useClinic();
  const [draft, setDraft] = useState<Draft>({ title: "", summaryText: null, benefitsText: null, observations: null, phases: {} });
  // "Personalizar": modo e opções desta proposta (rascunho até aplicar)
  const [custom, setCustom] = useState<{ mode: Mode; toggles: Toggles; imageIds: string[]; images: PatientImage[]; complaint: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"save" | "ai" | null>(null);
  const [source, setSource] = useState<"ai" | "fallback" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [view, setView] = useState<"doc" | "acao">("doc");

  // Em telas mais estreitas que a folha A4 (210mm ≈ 794px), reduz o documento para caber.
  // Só na tela: a impressão ignora (--doc-zoom vale apenas em @media screen).
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 16) / 794));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const load = useCallback(async () => {
    const data = await api.get<Proposal>(`/proposals/${id}`);
    setP(data);
    setDraft({ title: data.title, summaryText: data.summaryText, benefitsText: data.benefitsText, observations: data.observations, phases: Object.fromEntries(data.phases.map((ph) => [ph.id, ph.description])) });
    setVersion((v) => v + 1);
    setDirty(false);
  }, [id]);

  useEffect(() => {
    load().catch((e) => toast(e.message, "error"));
  }, [load, toast]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setDirty(true);
  };

  async function save() {
    if (!p) return;
    setBusy("save");
    try {
      await api.patch(`/proposals/${p.id}`, { ...draft, phases: Object.entries(draft.phases).map(([pid, description]) => ({ id: pid, description })) });
      await load();
      toast("Proposta salva");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function regenerate() {
    if (!p) return;
    setBusy("ai");
    try {
      const r = await api.post<{ texts: { summary: string; benefits: string; phases: { id: string; description: string }[] }; source: "ai" | "fallback" }>(`/proposals/${p.id}/texts`);
      setDraft((d) => ({ ...d, summaryText: r.texts.summary, benefitsText: r.texts.benefits, phases: Object.fromEntries(r.texts.phases.map((x) => [x.id, x.description])) }));
      setVersion((v) => v + 1);
      setDirty(true);
      setSource(r.source);
      toast(r.source === "ai" ? "Rascunho gerado pela IA. Revise e salve." : "IA desligada: textos padrão aplicados. Revise e salve.");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function moveStage(stage: Stage) {
    if (!p) return;
    const lostReason = stage === "perdida" ? window.prompt("Motivo da perda:", "Vai pensar / sem retorno") ?? undefined : undefined;
    if (stage === "perdida" && lostReason === undefined) return;
    await api.patch(`/proposals/${p.id}/stage`, { stage, lostReason });
    await load();
    toast(`Movida para ${STAGE_LABEL[stage]}`);
  }

  async function remove() {
    if (!p) return;
    setBusy("save");
    try {
      await api.del(`/proposals/${p.id}`);
      setDirty(false);
      toast("Orçamento excluído");
      navigate("/propostas");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Falha ao excluir", "error");
      setBusy(null);
    }
  }

  function openCustomize() {
    if (!p) return;
    const { imageIds, ...toggles } = p.options;
    setCustom({ mode: p.mode, toggles, imageIds, images: p.images, complaint: p.chiefComplaint ?? "" });
  }

  // Aplica o que está no "Personalizar" ao documento aberto. Se as opções forem iguais
  // ao padrão da clínica, a proposta volta a seguir o padrão (acompanha mudanças futuras);
  // se forem diferentes, ficam gravadas só nela.
  async function applyCustomize(close = true) {
    if (!p || !custom) return;
    setBusy("save");
    try {
      const fresh = await api.get<{ defaults: Record<Mode, Toggles> }>("/presentation/defaults");
      const base = fresh.defaults[custom.mode];
      const same = (Object.keys(custom.toggles) as (keyof Toggles)[]).every((k) => custom.toggles[k] === base[k]);
      await api.patch(`/proposals/${p.id}`, { mode: custom.mode, options: same ? { imageIds: custom.imageIds } : { ...custom.toggles, imageIds: custom.imageIds }, chiefComplaint: custom.complaint.trim() || null });
      const data = await api.get<Proposal>(`/proposals/${p.id}`);
      setP(data); // os textos em edição (draft) ficam como estão
      if (close) setCustom(null);
      toast(`Documento atualizado: ${MODE_LABEL[custom.mode]}${same ? " (padrão da clínica)" : " (personalizado só neste plano)"}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function chooseScenario(s: Scenario) {
    if (!p) return;
    await api.patch(`/proposals/${p.id}`, { paymentMethod: s.method, installments: s.installments, downPayment: s.downPayment, paymentInstrument: s.instrument });
    await load();
    toast(`Condição sugerida: ${s.label}`);
  }

  // Editor de condições (negociação): reabre o que a proposta já oferece
  const [pay, setPay] = useState<{ conds: CondDraft[]; chosen: string } | null>(null);
  const [paySim, setPaySim] = useState<PaymentSim | null>(null);
  function openPayment() {
    if (!p) return;
    const conds = draftsFromScenarios(p.scenarios);
    setPaySim(null);
    setPay({ conds, chosen: conds[Math.max(0, p.scenarios.findIndex((s) => s.chosen))]?.key ?? "" });
  }
  async function savePayment() {
    if (!p || !pay) return;
    const payload = paymentPayload(pay.conds, pay.chosen, paySim);
    if (!payload) return toast("Confira as condições: a sugerida precisa estar válida", "error");
    setBusy("save");
    try {
      await api.patch(`/proposals/${p.id}`, payload);
      await load();
      setPay(null);
      toast("Condições de pagamento atualizadas");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  if (!p) return <Spinner />;
  return (
    <div className="min-h-screen bg-paper">
      <div className="no-print sticky top-0 z-30 border-b border-line bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
          <Link to="/propostas" className="text-sm text-ink-2 hover:text-ink">
            ← Propostas
          </Link>
          <span className="text-line-2">|</span>
          <span className="text-sm font-medium">{p.patient.name}</span>
          <Badge tone={p.stage === "aceita" ? "green" : p.stage === "perdida" ? "rose" : "brand"}>{STAGE_LABEL[p.stage]}</Badge>
          <Select value={p.stage} onChange={(e) => void moveStage(e.target.value as Stage)} className="h-9 w-64 text-[13px] max-sm:w-full">
            {STAGES.map((s) => (
              <option key={s} value={s}>
                Mover para: {STAGE_LABEL[s]}
              </option>
            ))}
          </Select>
          <div className="flex overflow-hidden rounded-lg border border-line-2 text-[13px]" role="tablist" aria-label="Visão da proposta">
            {(["doc", "acao"] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cx("px-3 py-1.5 font-medium", view === v ? "bg-ink text-white" : "bg-card text-ink-2 hover:bg-paper")}>
                {v === "doc" ? "Proposta" : `Plano de ação${p.actionPlan.pending.count && p.actionPlan.accepted.count ? " •" : ""}`}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {source && <Badge tone={source === "ai" ? "green" : "neutral"}>{source === "ai" ? "rascunho da IA" : "texto padrão"} — revise antes de apresentar</Badge>}
            <Button size="sm" onClick={openCustomize} disabled={busy !== null} title="Escolher o que entra no documento do paciente">
              Personalizar · {MODE_LABEL[p.mode]}
            </Button>
            <Button size="sm" onClick={regenerate} disabled={busy !== null}>
              {busy === "ai" ? "Gerando…" : "Regenerar textos com IA"}
            </Button>
            <Button size="sm" variant={dirty ? "primary" : "secondary"} onClick={save} disabled={busy !== null || !dirty}>
              {busy === "save" ? "Salvando…" : dirty ? "Salvar alterações" : "Salvo"}
            </Button>
            <Button size="sm" variant="primary" onClick={() => window.print()}>
              Imprimir / Salvar PDF
            </Button>
            <Button size="sm" variant="ghost" className="text-rose" onClick={() => setConfirmDelete(true)} disabled={busy !== null} title="Excluir orçamento">
              Excluir
            </Button>
          </div>
        </div>
        {custom && (
          <Modal open onClose={() => setCustom(null)} title="Personalizar a apresentação" width="max-w-4xl">
            <GenerateOptions
              mode={custom.mode}
              onMode={(mode) => setCustom({ ...custom, mode, toggles: (clinic?.presentation.defaults ?? p.clinicDefaults)[mode] })}
              onSavedDefault={() => void applyCustomize(false)}
              toggles={custom.toggles}
              onToggles={(toggles) => setCustom({ ...custom, toggles })}
              ctx={
                {
                  phases: p.phases,
                  images: custom.images.filter((i) => custom.imageIds.includes(i.id)),
                  modelCases: p.modelCases.length,
                  hasComplaint: !!custom.complaint.trim(),
                } satisfies DocContext
              }
            >
              <div className="text-xs font-semibold uppercase tracking-wide text-mute">Imagens do paciente</div>
              <p className="mb-2 mt-1 text-xs text-ink-2">Toque no tipo para enviar uma foto ou exame. O que estiver marcado entra na apresentação.</p>
              <ImagePicker patientId={p.patient.id} images={custom.images} onImages={(images) => setCustom((c) => (c ? { ...c, images } : c))} selected={custom.imageIds} onSelected={(imageIds) => setCustom((c) => (c ? { ...c, imageIds } : c))} suggested={p.suggestedImages} />
              <label className="mt-4 block">
                <span className="text-xs font-semibold uppercase tracking-wide text-mute">Queixa principal (opcional)</span>
                <textarea value={custom.complaint} onChange={(e) => setCustom({ ...custom, complaint: e.target.value })} maxLength={600} rows={2} placeholder="Nas palavras do paciente: o que incomoda e o que ele espera do tratamento." className="mt-1 w-full rounded-lg border border-line-2 bg-card px-3 py-2 text-sm focus:border-brand" />
              </label>
            </GenerateOptions>
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => setCustom(null)}>Cancelar</Button>
              <Button variant="primary" onClick={() => void applyCustomize()} disabled={busy !== null}>
                Aplicar ao documento
              </Button>
            </div>
          </Modal>
        )}
        {pay && clinic && (
          <Modal open onClose={() => setPay(null)} title="Condições de pagamento" width="max-w-xl">
            <p className="mb-3 text-xs text-mute">
              Total do plano: <strong className="num text-ink">{brl(p.total)}</strong>. Todas as condições abaixo aparecem na proposta; a marcada vai como sugerida.
            </p>
            <CondicoesPagamento clinic={clinic} total={p.total} value={pay.conds} onChange={(conds) => setPay((cur) => (cur ? { ...cur, conds } : cur))} chosen={pay.chosen} onChosen={(chosen) => setPay((cur) => (cur ? { ...cur, chosen } : cur))} onSim={setPaySim} />
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => setPay(null)}>Cancelar</Button>
              <Button variant="primary" onClick={() => void savePayment()} disabled={busy !== null}>
                Salvar condições
              </Button>
            </div>
          </Modal>
        )}
        <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Excluir orçamento?">
          <p className="text-sm text-ink-2">
            O orçamento de <strong>{p.patient.name}</strong> ({p.title}) será removido do OdontoPlan, junto com fases, itens e histórico. Não dá para desfazer.
          </p>
          {p.externalId && (
            <p className="mt-2 text-sm text-ink-2">
              Ele veio do Clinicorp, onde continua existindo: a API deles não permite excluir. Aqui ele não voltará nas próximas sincronizações.
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setConfirmDelete(false)}>Cancelar</Button>
            <Button variant="danger" onClick={() => void remove()} disabled={busy !== null}>
              Excluir
            </Button>
          </div>
        </Modal>
        {view === "doc" && <p className="mx-auto max-w-[1200px] px-4 pb-2 text-xs text-mute sm:px-6">Todos os textos são editáveis: clique em um parágrafo para ajustar. O que você vê é o que sai no PDF.</p>}
      </div>

      {view === "acao" && (
        <div className="no-print">
          <PlanoAcao p={p} onUpdated={setP} />
        </div>
      )}

      {/* O documento fica montado (só oculto) para não perder edições e para a impressão sair sempre dele. */}
      <div className={cx("py-4 sm:py-8 print:block print:py-0", view !== "doc" && "hidden")}>
        <PropostaDoc p={p} draft={draft} set={set} version={version} zoom={zoom} onChoose={(sc) => void chooseScenario(sc)} onEditPayment={openPayment} />
      </div>
    </div>
  );
}
