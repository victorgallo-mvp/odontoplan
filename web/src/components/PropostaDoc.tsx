import { useMemo, useRef, type ReactNode } from "react";
import { brl, dateBR, dateLong, firstName, phaseTitle } from "../lib/format";
import { KIND_LABEL, isOn, publicPhaseName, publicTitle, type DocContext } from "../lib/presentation";
import { toothFillsOf } from "../lib/teeth";
import { CATEGORIES, CATEGORY_COLOR, CATEGORY_LABEL, type OptionKey, type PatientImage, type Proposal, type ProposalItem, type Scenario } from "../lib/types";
import { ApiImage } from "./ApiImage";
import { Odontograma, OdontogramaLegend } from "./Odontograma";
import { cx } from "./ui";

export interface Draft {
  title: string;
  summaryText: string | null;
  benefitsText: string | null;
  observations: string | null;
  phases: Record<string, string | null>;
}

export function Editable({ value, onChange, as = "p", className, placeholder, version }: { value: string | null; onChange: (v: string) => void; as?: "p" | "h1" | "span"; className?: string; placeholder?: string; version: number }) {
  const Tag = as;
  return (
    <Tag key={version} contentEditable suppressContentEditableWarning data-placeholder={placeholder ?? "Clique para escrever…"} className={cx("editable", className)} onBlur={(e) => onChange(e.currentTarget.innerText.trim())}>
      {value ?? ""}
    </Tag>
  );
}

const cssString = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\n\r]/g, " ");
const minutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);

/**
 * Documento que o paciente recebe. Cada seção só existe se a opção está ligada
 * E o plano tem o dado (sem páginas em branco). O que aparece na tela é o que
 * sai no PDF; a numeração "x de N" é impressa nas margens da página.
 */
export function PropostaDoc({ p, draft, set, version, zoom, onChoose, onEditPayment }: { p: Proposal; draft: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; version: number; zoom: number; onChoose: (s: Scenario) => void; onEditPayment: () => void }) {
  const brand = p.clinic.primaryColor;
  const number = p.id.slice(-6).toUpperCase();
  const first = firstName(p.patient.name);
  const allItems = p.phases.flatMap((ph) => ph.items);
  const images = p.options.imageIds.map((id) => p.images.find((i) => i.id === id)).filter((i): i is PatientImage => !!i);
  const ctx: DocContext = { phases: p.phases, images, modelCases: p.modelCases.length, hasComplaint: !!p.chiefComplaint?.trim() };
  const on = (k: OptionKey) => isOn(k, p.options, ctx);
  const complete = p.mode === "completo";
  const showValues = on("itemValues");
  const panoramics = on("patientImages") ? images.filter((i) => i.kind === "panoramica") : [];
  const others = on("patientImages") ? images.filter((i) => i.kind !== "panoramica") : [];
  // "antes" e "depois" lado a lado; o resto em grade
  const before = others.find((i) => i.kind === "antes");
  const after = others.find((i) => i.kind === "depois");
  const pair = before && after ? [before, after] : [];
  const grid = others.filter((i) => !pair.includes(i));
  const phaseTotal = (items: ProposalItem[]) => items.reduce((s, i) => s + i.total, 0);
  // com "agrupar por fases" desligado, tudo vira uma lista única
  const groups = on("phases") ? p.phases.map((ph) => ({ id: ph.id, title: phaseTitle(ph.order, publicPhaseName(ph.name)), items: ph.items })) : [{ id: "all", title: "", items: allItems }];
  const cheapest = p.scenarios.length > 1 ? [...p.scenarios].sort((a, b) => a.total - b.total)[0] : undefined;
  const how = (s: Scenario) => (s.instrument ? { boleto: "boleto", pix: "Pix", cheque: "cheque", carne: "carnê" }[s.instrument] : "boleto ou Pix");

  const LogoImpl = ({ size = 44 }: { size?: number }) =>
    p.logoImageId ? (
      <ApiImage id={p.logoImageId} alt="" className="object-contain" />
    ) : (
      <div className="flex shrink-0 items-center justify-center rounded-xl text-white" style={{ background: brand, width: size, height: size }}>
        <span className="font-serif text-xl font-semibold">{p.clinic.name.replace(/^(Cl[ií]nica|Instituto)\s+/i, "").charAt(0)}</span>
      </div>
    );

  const HeaderImpl = ({ right }: { right: ReactNode }) => (
    <div className="mb-8 flex items-start justify-between gap-6">
      <div className="flex items-center gap-3">
        <div className="flex h-11 max-w-40 items-center [&>img]:max-h-11">
          <Logo />
        </div>
        <div>
          <div className="text-[13px] font-semibold leading-tight">{p.clinic.name}</div>
          <div className="text-[11px] text-ink-2">
            {p.clinic.city}/{p.clinic.state}
          </div>
        </div>
      </div>
      <div className="text-right text-[11px] leading-relaxed text-ink-2">{right}</div>
    </div>
  );
  const FooterImpl = () => (
    <div className="doc-footer flex items-center justify-between border-t border-line pt-3 text-[10.5px] text-mute">
      <span>
        {p.clinic.name} · {p.clinic.city}/{p.clinic.state}
      </span>
      <span>
        {complete ? "Proposta" : "Orçamento"} nº {number}
      </span>
    </div>
  );
  const KickerImpl = ({ children }: { children: ReactNode }) => (
    <div className="kicker" style={{ color: brand }}>
      {children}
    </div>
  );
  const SheetImpl = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
    <div className="doc-section">
      <Header right={right ?? p.patient.name} />
      {children}
      <Footer />
    </div>
  );

  const ItemsTableImpl = ({ items, subtotalLabel }: { items: ProposalItem[]; subtotalLabel?: string }) => (
    <table>
      <thead>
        <tr>
          <th>Procedimento</th>
          <th>Dente / região</th>
          {on("duration") && <th>Duração</th>}
          <th className="num">Qtd</th>
          {showValues && <th className="num">Valor unitário</th>}
          {showValues && <th className="num">Total</th>}
        </tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.id} className="avoid-break">
            <td>
              <div className="font-medium">{it.description}</div>
              {on("explanations") && it.explanation && <div className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{it.explanation}</div>}
            </td>
            <td className="whitespace-nowrap">{it.toothRegion ?? "—"}</td>
            {on("duration") && <td className="whitespace-nowrap">{minutes(it.procedure.durationMin)}</td>}
            <td className="num">{it.quantity}</td>
            {showValues && <td className="num">{brl(it.unitPrice)}</td>}
            {showValues && <td className="num font-medium">{brl(it.total)}</td>}
          </tr>
        ))}
        {showValues && subtotalLabel && (
          <tr className="keep-with-previous">
            <td colSpan={on("duration") ? 5 : 4} className="text-right text-[11px] text-ink-2">
              {subtotalLabel}
            </td>
            <td className="num font-semibold">{brl(phaseTotal(items))}</td>
          </tr>
        )}
      </tbody>
    </table>
  );

  const OdontogramFigureImpl = ({ items, caption }: { items: ProposalItem[]; caption: string }) => {
    const fills = toothFillsOf(items, (i) => i.toothRegion, (i) => CATEGORY_COLOR[i.procedure.category]);
    const teeth = Object.keys(fills);
    if (teeth.length === 0) return null;
    const used = CATEGORIES.filter((c) => items.some((i) => i.procedure.category === c));
    return (
      <figure className="avoid-break mt-4 rounded-xl border border-line px-4 py-3">
        <figcaption className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-2">
          <span>{caption}</span>
          <OdontogramaLegend items={used.map((c) => ({ color: CATEGORY_COLOR[c], label: CATEGORY_LABEL[c] }))} />
        </figcaption>
        <Odontograma className="mx-auto max-w-[125mm]" fills={fills} showDeciduous={teeth.some((t) => Number(t) >= 51)} label={`${caption}: ${teeth.join(", ")}`} />
      </figure>
    );
  };

  const PaymentImpl = () => (
    <>
      <h2 className="mt-8 text-lg font-semibold">Condições de pagamento</h2>
      <p className="mt-1 text-[11.5px] text-ink-2">
        {p.scenarios.length > 1 ? "Escolha a forma que couber melhor no seu orçamento. Os valores abaixo já mostram descontos e taxas." : "Os valores abaixo já mostram descontos e taxas."}
        <button onClick={onEditPayment} className="no-print ml-2 font-medium text-brand hover:underline">
          Editar condições
        </button>
      </p>
      <div className={cx("mt-4 grid gap-x-3 gap-y-4", p.scenarios.length === 1 ? "grid-cols-1" : p.scenarios.length === 2 || p.scenarios.length === 4 ? "grid-cols-2" : "grid-cols-3")}>
        {p.scenarios.map((s) => {
          const chosen = !!s.chosen;
          const noInterest = s.installments > 1 && s.delta === 0;
          const badge = s === cheapest ? "Menor total" : noInterest ? "Sem juros" : null;
          return (
            <div key={s.key ?? s.label} className={cx("avoid-break relative rounded-2xl border p-4", chosen ? "border-2" : "border-line")} style={chosen ? { borderColor: brand } : undefined}>
              {badge && (
                <span className="absolute -top-2.5 left-4 rounded-full px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white" style={{ background: s === cheapest ? brand : "#3f4b57" }}>
                  {badge}
                </span>
              )}
              <div className="text-[13px] font-semibold">
                {s.method === "avista" ? "À vista no Pix ou dinheiro" : s.method === "cartao" ? (s.downPayment > 0 ? "Entrada + cartão de crédito" : "Cartão de crédito") : s.downPayment > 0 ? `Entrada + ${how(s)}` : `Parcelado no ${how(s)}`}
              </div>
              <div className="serif num mt-2 text-[21px] font-semibold leading-none">{s.installments > 1 ? `${s.installments}× ${brl(s.installmentValue)}` : brl(s.total - s.downPayment)}</div>
              <div className="mt-2 text-[11px] leading-snug text-ink-2">
                {s.method === "avista" &&
                  (s.delta < 0 ? (
                    <>
                      <strong>{Math.abs(s.ratePct)}% de desconto.</strong> Você economiza {brl(Math.abs(s.delta))}.
                    </>
                  ) : (
                    <>Pagamento único de {brl(s.total)}.</>
                  ))}
                {s.method === "cartao" && (
                  <>
                    {s.downPayment > 0 && `Entrada de ${brl(s.downPayment)} + ${s.installments === 1 ? "o restante" : `${s.installments} parcelas`} no cartão. `}
                    Total de {brl(s.total)}
                    {s.delta > 0 ? `, já com ${brl(s.delta)} de taxas do cartão.` : ", sem acréscimo."}
                  </>
                )}
                {s.method === "boleto" && (
                  <>
                    {s.downPayment > 0 ? `Entrada de ${brl(s.downPayment)} + ` : ""}
                    {s.installments === 1 ? "1 parcela" : `${s.installments} parcelas sem juros`}
                    {s.downPayment > 0 ? "" : ", sem entrada"}. Total de {brl(s.total)}.
                  </>
                )}
              </div>
              {chosen ? (
                <div className="mt-2 text-[10px] font-medium" style={{ color: brand }}>
                  condição sugerida
                </div>
              ) : (
                <button onClick={() => onChoose(s)} className="no-print mt-2 text-[11px] font-medium text-brand hover:underline">
                  Marcar como sugerida
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );

  const TotalsImpl = () => (
    <div className="avoid-break mt-4 overflow-hidden rounded-2xl border border-line">
      {showValues &&
        on("phases") &&
        p.phases.map((ph) => (
          <div key={ph.id} className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3 text-[13px]">
            <span>
              {phaseTitle(ph.order, publicPhaseName(ph.name))} <span className="text-[11px] text-ink-2">({ph.items.length} {ph.items.length === 1 ? "procedimento" : "procedimentos"})</span>
            </span>
            <span className="num font-medium">{brl(phaseTotal(ph.items))}</span>
          </div>
        ))}
      {showValues && p.discount > 0 && (
        <div className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3 text-[13px]">
          <span>Desconto</span>
          <span className="num font-medium">− {brl(p.discount)}</span>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-4 px-5 py-4" style={{ background: `${brand}14` }}>
        <span className="text-[15px] font-semibold">Total do tratamento</span>
        <span className="serif num text-xl font-semibold">{brl(p.total)}</span>
      </div>
    </div>
  );

  const ValidityImpl = () => (
    <p className="avoid-break mt-8 text-[12px] leading-relaxed text-ink-2">
      Esta proposta é válida até <strong className="text-ink">{dateLong(p.validUntil)}</strong>. Após essa data, os valores poderão ser revistos. Caso o exame clínico indique procedimentos adicionais, eles serão apresentados separadamente e realizados somente com a sua aprovação prévia.
    </p>
  );

  const SignatureImpl = () => (
    <div className="avoid-break mt-14 grid grid-cols-2 gap-12">
      <div className="border-t border-ink-2 pt-2 text-center text-xs">
        <strong>{p.patient.name}</strong>
        <br />
        <span className="text-mute">Paciente ou responsável</span>
      </div>
      <div className="border-t border-ink-2 pt-2 text-center text-xs">
        <strong>{p.dentist.name}</strong>
        <br />
        <span className="text-mute">{p.dentist.cro ?? "Cirurgião-dentista responsável"}</span>
      </div>
    </div>
  );

  const ComplaintImpl = () => (
    <div className="avoid-break mt-6 rounded-2xl px-5 py-4" style={{ background: `${brand}10` }}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">O que você nos contou</div>
      <p className="mt-1 text-[13.5px] leading-relaxed">“{p.chiefComplaint}”</p>
    </div>
  );

  const figureLabel = (img: PatientImage) => [KIND_LABEL[img.kind], img.tooth ? `dente ${img.tooth}` : null].filter(Boolean).join(" · ");
  const ImageSheetsImpl = () => (
    <>
      {panoramics.map((img) => (
        <Sheet key={img.id}>
          <Kicker>Exame de imagem</Kicker>
          <h2 className="mt-1 text-[26px] font-semibold leading-tight">Sua radiografia, em destaque.</h2>
          <p className="mt-2 text-[12.5px] text-ink-2">Esta é a imagem que orienta o planejamento. Ela ocupa a página inteira para você ver com calma os dentes e as regiões que serão tratadas.</p>
          <figure className="mt-5 rounded-2xl border border-line p-3">
            <div className="flex items-center justify-center overflow-hidden rounded-xl bg-[#111a22]">
              <ApiImage id={img.id} alt="Radiografia panorâmica do paciente" className="max-h-[175mm] w-full object-contain" />
            </div>
            <figcaption className="px-1 pt-3 text-[12px]">
              <strong>Radiografia panorâmica</strong>
              {img.caption && <span className="text-ink-2"> · {img.caption}</span>}
            </figcaption>
          </figure>
        </Sheet>
      ))}
      {(pair.length > 0 || grid.length > 0) && (
        <Sheet>
          <Kicker>Exames e fotos</Kicker>
          <h2 className="mt-1 text-[26px] font-semibold leading-tight">As imagens do seu caso.</h2>
          {pair.length > 0 && (
            <div className="avoid-break mt-5 grid grid-cols-2 gap-3">
              {pair.map((img) => (
                <figure key={img.id} className="rounded-2xl border border-line p-2">
                  <div className="flex items-center justify-center overflow-hidden rounded-xl bg-paper">
                    <ApiImage id={img.id} alt={KIND_LABEL[img.kind]} className="max-h-[70mm] w-full object-contain" />
                  </div>
                  <figcaption className="px-1 pt-2 text-[11.5px]">
                    <strong>{KIND_LABEL[img.kind]}</strong>
                    {img.caption && <span className="text-ink-2"> · {img.caption}</span>}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3">
            {grid.map((img) => (
              <figure key={img.id} className="avoid-break rounded-2xl border border-line p-2">
                <div className={cx("flex items-center justify-center overflow-hidden rounded-xl", img.kind === "periapical" || img.kind === "tomografia" ? "bg-[#111a22]" : "bg-paper")}>
                  <ApiImage id={img.id} alt={figureLabel(img)} className="max-h-[78mm] w-full object-contain" />
                </div>
                <figcaption className="px-1 pt-2 text-[11.5px]">
                  <strong>{figureLabel(img)}</strong>
                  {img.caption && <span className="text-ink-2"> · {img.caption}</span>}
                </figcaption>
              </figure>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );

  const CasesSheetImpl = () =>
    on("modelCases") ? (
      <Sheet>
        <Kicker>Resultados</Kicker>
        <h2 className="mt-1 text-[26px] font-semibold leading-tight">Casos parecidos com o seu.</h2>
        <p className="mt-2 text-[12.5px] text-ink-2">Tratamentos realizados aqui na clínica, do mesmo tipo que estamos propondo para você.</p>
        <div className="mt-5 space-y-5">
          {p.modelCases.map((c) => (
            <div key={c.id} className="avoid-break rounded-2xl border border-line p-3">
              <div className="grid grid-cols-2 gap-3">
                {[
                  { id: c.beforeImageId, label: "Antes" },
                  { id: c.afterImageId, label: "Depois" },
                ]
                  .filter((x) => x.id)
                  .map((x) => (
                    <figure key={x.label}>
                      <div className="flex items-center justify-center overflow-hidden rounded-xl bg-paper">
                        <ApiImage id={x.id!} alt={`${c.title}: ${x.label.toLowerCase()}`} className="max-h-[58mm] w-full object-contain" />
                      </div>
                      <figcaption className="pt-1 text-center text-[10.5px] font-semibold uppercase tracking-wide text-ink-2">{x.label}</figcaption>
                    </figure>
                  ))}
              </div>
              <div className="px-1 pt-2 text-[12.5px]">
                <strong>{c.title}</strong>
                {c.description && <span className="text-ink-2"> · {c.description}</span>}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[10.5px] text-mute">Imagens de pacientes da clínica, usadas com autorização. Cada caso é único e os resultados variam de pessoa para pessoa.</p>
      </Sheet>
    ) : null;

  // As peças acima são recriadas a cada render. Para o React não desmontar a árvore
  // (o que tiraria o cursor de um texto em edição e recarregaria as imagens), o JSX
  // usa componentes de identidade fixa que só repassam para a versão mais recente.
  const impls = { Logo: LogoImpl, Header: HeaderImpl, Footer: FooterImpl, Kicker: KickerImpl, Sheet: SheetImpl, ItemsTable: ItemsTableImpl, OdontogramFigure: OdontogramFigureImpl, Payment: PaymentImpl, Totals: TotalsImpl, Validity: ValidityImpl, Signature: SignatureImpl, Complaint: ComplaintImpl, ImageSheets: ImageSheetsImpl, CasesSheet: CasesSheetImpl };
  const latest = useRef(impls);
  latest.current = impls;
  const { Logo, Header, Footer, Kicker, Sheet, ItemsTable, OdontogramFigure, Payment, Totals, Validity, Signature, Complaint, ImageSheets, CasesSheet } = useMemo(
    () => Object.fromEntries(Object.keys(impls).map((k) => [k, (props: never) => (latest.current[k as keyof typeof impls] as (p: never) => ReactNode)(props)])) as unknown as typeof impls,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Rodapé e numeração impressos nas margens de cada página (vale para o PDF inteiro,
  // inclusive quando uma seção ocupa mais de uma página).
  const pageCss = `@media print { @page { size: A4; margin: 14mm 16mm 17mm;
    @bottom-left { content: "${cssString(`${p.clinic.name} · ${p.clinic.city}/${p.clinic.state}`)}"; font-family: "IBM Plex Sans", sans-serif; font-size: 8pt; color: #8a94a6; }
    @bottom-right { content: "${complete ? "Proposta" : "Orçamento"} nº ${number} · " counter(page) " de " counter(pages); font-family: "IBM Plex Sans", sans-serif; font-size: 8pt; color: #8a94a6; } } }`;

  return (
    <article className="doc" style={{ "--doc-zoom": zoom } as React.CSSProperties}>
      <style>{pageCss}</style>

      {complete ? (
        <>
          {/* ── Capa e resumo ── */}
          <Sheet
            right={
              <>
                <strong className="text-ink">Proposta nº {number}</strong>
                <br />
                {dateLong(p.createdAt)}
              </>
            }
          >
            <Kicker>Plano de tratamento personalizado</Kicker>
            <Editable as="h1" version={version} value={publicTitle(draft.title)} onChange={(v) => set("title", v || p.title)} className="mt-2 text-[34px] font-semibold leading-[1.12]" />
            <p className="mt-3 max-w-[150mm] text-[13.5px] leading-relaxed text-ink-2">
              {first}, preparamos esta proposta para você entender, sem termos complicados, o que será feito, em qual ordem e qual será o investimento.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-line px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-2">Preparado para</div>
                <div className="mt-1 text-[15px] font-semibold">{p.patient.name}</div>
                <div className="text-[11px] text-ink-2">Paciente</div>
              </div>
              <div className="rounded-2xl border border-line px-5 py-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-2">Responsável técnico</div>
                <div className="mt-1 text-[15px] font-semibold">{p.dentist.name}</div>
                <div className="text-[11px] text-ink-2">{[p.dentist.cro, p.dentist.specialty].filter(Boolean).join(" · ") || "Cirurgião-dentista"}</div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <div className="rounded-2xl px-5 py-4" style={{ background: `${brand}14` }}>
                <div className="serif num text-2xl font-semibold">{allItems.length}</div>
                <div className="text-[11px] text-ink-2">{allItems.length === 1 ? "procedimento planejado" : "procedimentos planejados"}</div>
              </div>
              <div className="rounded-2xl px-5 py-4" style={{ background: `${brand}14` }}>
                <div className="serif num text-2xl font-semibold">{p.phases.length}</div>
                <div className="text-[11px] text-ink-2">{p.phases.length === 1 ? "etapa de tratamento" : "etapas de tratamento"}</div>
              </div>
              <div className="rounded-2xl px-5 py-4 text-white" style={{ background: brand }}>
                <div className="serif num text-2xl font-semibold">{brl(p.total)}</div>
                <div className="text-[11px] opacity-90">investimento total do plano</div>
              </div>
            </div>
            {on("complaint") && <Complaint />}
            <section className="mt-8">
              <h2 className="text-lg font-semibold">Resumo do seu tratamento</h2>
              <Editable version={version} value={draft.summaryText} onChange={(v) => set("summaryText", v)} className="mt-2 text-[13.5px] leading-relaxed" placeholder="Resumo do plano em linguagem simples…" />
            </section>
            {on("timeline") && (
              <section className="avoid-break mt-7">
                <h2 className="text-lg font-semibold">Cronograma das etapas</h2>
                <ol className="mt-3">
                  {p.phases.map((ph, i) => (
                    <li key={ph.id} className="flex gap-4">
                      <div className="flex flex-col items-center">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white" style={{ background: brand }}>
                          {ph.order}
                        </span>
                        {i < p.phases.length - 1 && <span className="w-px flex-1" style={{ background: `${brand}55` }} />}
                      </div>
                      <div className={cx("flex flex-1 items-baseline justify-between gap-4", i < p.phases.length - 1 ? "pb-4" : "")}>
                        <div>
                          <div className="text-[13.5px] font-semibold">{publicPhaseName(ph.name).replace(/^fase\s*\d+\s*[—–:-]\s*/i, "")}</div>
                          <div className="text-[11.5px] text-ink-2">
                            {ph.items.length} {ph.items.length === 1 ? "procedimento" : "procedimentos"}
                            {i === 0 ? " · é por onde começamos" : ""}
                          </div>
                        </div>
                        {/* com desconto na proposta os subtotais não somam o total: fica só o total */}
                        {showValues && p.discount === 0 && <div className="num text-[13px] font-medium">{brl(phaseTotal(ph.items))}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </Sheet>

          <ImageSheets />

          {/* ── Procedimentos ── */}
          <Sheet>
            <Kicker>Detalhamento</Kicker>
            <h2 className="mt-1 text-[26px] font-semibold leading-tight">O que será feito, passo a passo.</h2>
            <div className="mt-5 space-y-8">
              {groups.map((g) => (
                <div key={g.id}>
                  {g.title && (
                    <h3 className="flex items-center gap-2 text-[15px] font-semibold">
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: brand }} />
                      {g.title}
                    </h3>
                  )}
                  {g.id !== "all" && (
                    <section>
                      <Editable version={version} value={draft.phases[g.id] ?? null} onChange={(v) => set("phases", { ...draft.phases, [g.id]: v })} className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2" placeholder="Explique esta etapa para o paciente…" />
                    </section>
                  )}
                  <div className="mt-3">
                    <ItemsTable items={g.items} subtotalLabel={g.id !== "all" && p.phases.length > 1 ? "Subtotal da etapa" : undefined} />
                  </div>
                  {on("odontogram") && <OdontogramFigure items={g.items} caption={g.id === "all" ? "Dentes que serão tratados" : "Dentes tratados nesta etapa"} />}
                </div>
              ))}
            </div>
            <p className="avoid-break mt-6 rounded-xl bg-amber-soft px-4 py-3 text-[11.5px] leading-relaxed text-ink">
              <strong>Transparência:</strong> se durante o tratamento surgir a necessidade de algum procedimento adicional, ele será explicado e só será realizado com a sua aprovação prévia.
            </p>
          </Sheet>

          <CasesSheet />

          {/* ── Investimento ── */}
          <Sheet
            right={
              <>
                Proposta nº <strong className="text-ink">{number}</strong>
                {on("validity") && (
                  <>
                    <br />
                    Válida até {dateBR(p.validUntil)}
                  </>
                )}
              </>
            }
          >
            <Kicker>Investimento</Kicker>
            <h2 className="mt-1 text-[26px] font-semibold leading-tight">Condições claras, sem surpresas.</h2>
            <Totals />
            {on("payment") && <Payment />}
            <section className="avoid-break mt-8">
              <h2 className="text-lg font-semibold">Por que vale a pena</h2>
              <Editable version={version} value={draft.benefitsText} onChange={(v) => set("benefitsText", v)} className="mt-2 text-[13px] leading-relaxed" placeholder="Benefícios de concluir o tratamento…" />
            </section>
            <section className="avoid-break mt-6">
              <h2 className="text-[14px] font-semibold">Observações</h2>
              <Editable version={version} value={draft.observations} onChange={(v) => set("observations", v)} className="mt-1.5 min-h-8 text-[12.5px] leading-relaxed text-ink-2" placeholder="Espaço para combinados, alergias informadas, prioridades do paciente…" />
            </section>
            <div className="avoid-break mt-8">
              <h2 className="text-lg font-semibold">Próximos passos</h2>
              <div className="mt-3 grid grid-cols-3 gap-3">
                {[
                  ["Aprove o plano", "Confirme a proposta e a forma de pagamento escolhida."],
                  ["Agende o início", "Definimos juntos as datas de cada sessão do tratamento."],
                  ["Receba as orientações", "Você sai sabendo os cuidados antes e depois de cada etapa."],
                ].map(([title, body], i) => (
                  <div key={title} className="rounded-2xl px-4 py-3" style={{ background: `${brand}10` }}>
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[12px]" style={{ color: brand }}>
                        {i + 1}
                      </span>
                      {title}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-ink-2">{body}</p>
                  </div>
                ))}
              </div>
            </div>
            {on("validity") && <Validity />}
            {on("signature") && <Signature />}
          </Sheet>
        </>
      ) : (
        <>
          {/* ── Orçamento rápido: uma página ── */}
          <Sheet
            right={
              <>
                <strong className="text-ink">Orçamento nº {number}</strong>
                <br />
                {dateLong(p.createdAt)}
              </>
            }
          >
            <Kicker>Orçamento</Kicker>
            <Editable as="h1" version={version} value={publicTitle(draft.title)} onChange={(v) => set("title", v || p.title)} className="mt-1 text-[26px] font-semibold leading-tight" />
            <div className="mt-3 flex flex-wrap gap-x-8 gap-y-1 text-[12.5px]">
              <span>
                <span className="text-ink-2">Paciente: </span>
                <strong>{p.patient.name}</strong>
              </span>
              <span>
                <span className="text-ink-2">Responsável técnico: </span>
                <strong>{p.dentist.name}</strong>
                {p.dentist.cro ? ` · ${p.dentist.cro}` : ""}
              </span>
            </div>
            {on("complaint") && <Complaint />}
            <div className="mt-5 space-y-5">
              {groups.map((g) => (
                <div key={g.id}>
                  {g.title && <h3 className="mb-1.5 text-[13.5px] font-semibold">{g.title}</h3>}
                  <ItemsTable items={g.items} subtotalLabel={g.id !== "all" && p.phases.length > 1 ? "Subtotal da etapa" : undefined} />
                </div>
              ))}
            </div>
            {on("odontogram") && <OdontogramFigure items={allItems} caption="Dentes que serão tratados" />}
            <Totals />
            {on("payment") && <Payment />}
            <section className="avoid-break mt-6">
              <Editable version={version} value={draft.observations} onChange={(v) => set("observations", v)} className="min-h-6 text-[12px] leading-relaxed text-ink-2" placeholder="Observações (opcional)…" />
            </section>
            {on("validity") && <Validity />}
            {on("signature") && <Signature />}
          </Sheet>
          <ImageSheets />
          <CasesSheet />
        </>
      )}
    </article>
  );
}
