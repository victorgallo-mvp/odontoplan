import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { brl0, pct } from "../lib/format";
import type { Dentist } from "../lib/types";
import { Badge, Card, Select, Spinner, cx } from "../components/ui";

interface Slice { key: string; label: string; count: number; decided: number; accepted: number; noResponse: number; rate: number | null; value: number; acceptedValue: number }
interface Report {
  periodDays: number;
  totals: Slice;
  funnel: { key: string; label: string; count: number; value: number; rate: number | null }[];
  byMode: Slice[];
  byImages: Slice[];
  byPayment: Slice[];
  byDiscount: (Slice & { discountValue: number })[];
  procedures: { name: string; quoted: number; accepted: number; declined: number; pending: number; rate: number | null; quotedValue: number; acceptedValue: number }[];
  dentists: (Slice & { avgTicket: number; avgDiscountPct: number })[];
  noResponse: { days: number; count: number; value: number };
  open: { count: number; value: number; expiredCount: number; expiredValue: number; avgDaysToApprove: number | null; medianDaysToApprove: number | null };
}

const PERIODS = [
  { days: 30, label: "30 dias" },
  { days: 90, label: "90 dias" },
  { days: 365, label: "12 meses" },
  { days: 0, label: "Tudo" },
];
/** Abaixo disto a taxa é só um indício: mostramos o número de decididas ao lado. */
const SMALL = 10;

function Rate({ s }: { s: Pick<Slice, "rate" | "decided" | "accepted"> }) {
  if (s.rate === null) return <span className="text-mute">sem decididas</span>;
  return (
    <span className="num">
      <strong>{pct(s.rate)}</strong> <span className="text-xs text-mute">({s.accepted} de {s.decided})</span>
    </span>
  );
}

function Compare({ title, question, rows, extra }: { title: string; question: string; rows: Slice[]; extra?: (s: Slice) => string }) {
  const max = Math.max(0.0001, ...rows.map((r) => r.rate ?? 0));
  const thin = rows.some((r) => r.count > 0 && r.decided < SMALL);
  return (
    <Card title={title} action={thin ? <Badge tone="amber">amostra pequena</Badge> : undefined}>
      <p className="-mt-2 mb-4 text-xs text-ink-2">{question}</p>
      <ul className="space-y-3.5">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="font-medium">{r.label}</span>
              <Rate s={r} />
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-black/6">
              <div className="h-full rounded-full bg-brand" style={{ width: `${((r.rate ?? 0) / max) * 100}%` }} />
            </div>
            <div className="num mt-1 text-xs text-mute">
              {r.count} {r.count === 1 ? "proposta" : "propostas"} · {brl0(r.value)} orçados · {brl0(r.acceptedValue)} aprovados{extra ? ` · ${extra(r)}` : ""}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Relatorios() {
  const [days, setDays] = useState(90);
  const [dentistId, setDentistId] = useState("");
  const [dentists, setDentists] = useState<Dentist[]>([]);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<Dentist[]>("/dentists").then(setDentists).catch(() => {});
  }, []);
  useEffect(() => {
    setData(null);
    api.get<Report>(`/reports?days=${days}${dentistId ? `&dentistId=${dentistId}` : ""}`).then(setData).catch((e) => setError(e.message));
  }, [days, dentistId]);

  if (error) return <p className="p-8 text-rose">{error}</p>;
  // Primeiro os que já têm decisão, do que menos fecha para o que mais fecha; depois os só em aberto.
  const stuck = data
    ? data.procedures
        .filter((p) => p.quoted >= 3)
        .sort((a, b) => Number(a.rate === null) - Number(b.rate === null) || (a.rate ?? 0) - (b.rate ?? 0) || b.quoted - a.quoted)
    : [];

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-8 sm:py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Relatórios comerciais</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-2">O que faz um orçamento fechar: por tipo de apresentação, desconto, forma de pagamento, procedimento e dentista. Conta as propostas criadas no período.</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <Select value={dentistId} onChange={(e) => setDentistId(e.target.value)} className="w-52 max-sm:flex-1" aria-label="Dentista">
            <option value="">Todos os dentistas</option>
            {dentists.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <div className="inline-flex rounded-lg border border-line-2 bg-card p-0.5 text-sm">
            {PERIODS.map((p) => (
              <button key={p.days} onClick={() => setDays(p.days)} className={cx("rounded-md px-3 py-1.5", days === p.days ? "bg-ink text-white" : "text-ink-2 hover:text-ink")}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {!data ? (
        <Spinner />
      ) : data.totals.count === 0 ? (
        <p className="rounded-xl border border-dashed border-line-2 p-8 text-center text-sm text-mute">Nenhuma proposta criada neste período.</p>
      ) : (
        <>
          <Card title="Funil" action={<span className="text-xs text-mute">aprovação geral <Rate s={data.totals} /></span>}>
            <ol className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {data.funnel.map((s, i) => (
                <li key={s.key} className={cx("rounded-xl p-4", s.key === "aprovados" ? "bg-green-soft" : s.key === "pagos" ? "bg-brand-soft" : "bg-paper")}>
                  <div className="text-xs text-ink-2">{s.label}</div>
                  <div className="num mt-1 text-2xl font-semibold">{s.count}</div>
                  <div className="num text-xs text-ink-2">{brl0(s.value)}</div>
                  <div className="num mt-2 text-xs text-mute">{i === 0 || s.rate === null ? "ponto de partida" : `${pct(s.rate)} da etapa anterior`}</div>
                </li>
              ))}
            </ol>
          </Card>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card p-5">
              <div className="text-[13px] text-ink-2">Sem resposta</div>
              <div className={cx("num mt-1 text-[26px] font-semibold leading-tight", data.noResponse.count > 0 && "text-rose")}>{brl0(data.noResponse.value)}</div>
              <div className="mt-1 text-xs text-mute">
                {data.noResponse.count} vencidas há mais de {data.noResponse.days} dias. Contam como não fechadas na taxa de aprovação.
              </div>
            </div>
            <div className="card p-5">
              <div className="text-[13px] text-ink-2">Parado em orçamento aberto</div>
              <div className="num mt-1 text-[26px] font-semibold leading-tight">{brl0(data.open.value)}</div>
              <div className="mt-1 text-xs text-mute">{data.open.count} propostas aguardando decisão</div>
            </div>
            <div className="card p-5">
              <div className="text-[13px] text-ink-2">Abertos e vencidos</div>
              <div className={cx("num mt-1 text-[26px] font-semibold leading-tight", data.open.expiredCount > 0 && "text-amber")}>{brl0(data.open.expiredValue)}</div>
              <div className="mt-1 text-xs text-mute">{data.open.expiredCount} com a validade passada há até {data.noResponse.days} dias: ainda dá para retomar</div>
            </div>
            <div className="card p-5">
              <div className="text-[13px] text-ink-2">Tempo até aprovar</div>
              <div className="num mt-1 text-[26px] font-semibold leading-tight">{data.open.medianDaysToApprove === null ? "–" : `${Math.round(data.open.medianDaysToApprove)} dias`}</div>
              <div className="mt-1 text-xs text-mute">{data.open.avgDaysToApprove === null ? "nenhuma aprovada no período" : `mediana; a média é ${Math.round(data.open.avgDaysToApprove)} dias`}</div>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Compare title="Tipo de apresentação" question="Plano completo fecha mais que orçamento rápido?" rows={data.byMode} />
            <Compare title="Imagens do paciente" question="Mostrar a radiografia e as fotos ajuda a fechar?" rows={data.byImages} />
            <Compare title="Forma de pagamento sugerida" question="Qual condição fecha mais?" rows={data.byPayment} />
            <Compare title="Desconto" question="Desconto fecha venda ou só reduz a margem?" rows={data.byDiscount} extra={(s) => `${brl0((s as Slice & { discountValue: number }).discountValue)} concedidos`} />
          </div>

          <Card title="Procedimentos: orçado × vendido" className="mt-4" action={<span className="text-xs text-mute">orçados 3 vezes ou mais; primeiro os que menos fecham</span>}>
            {stuck.length === 0 ? (
              <p className="text-sm text-mute">Nenhum procedimento foi orçado 3 vezes ou mais neste período.</p>
            ) : (
              <table className="scroll-x w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-mute">
                    <th className="pb-2 font-medium">Procedimento</th>
                    <th className="pb-2 pl-4 text-right font-medium">Orçado</th>
                    <th className="pb-2 pl-4 text-right font-medium">Vendido</th>
                    <th className="pb-2 pl-4 text-right font-medium">Recusado</th>
                    <th className="pb-2 pl-4 text-right font-medium">Em aberto</th>
                    <th className="pb-2 pl-4 text-right font-medium">Fechamento</th>
                    <th className="pb-2 pl-4 text-right font-medium">Valor orçado</th>
                    <th className="pb-2 pl-4 text-right font-medium">Valor vendido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {stuck.slice(0, 20).map((p) => {
                    const conv = p.rate;
                    return (
                      <tr key={p.name}>
                        <td className="py-2 pr-3 font-medium">{p.name}</td>
                        <td className="num py-2 pl-4 text-right">{p.quoted}</td>
                        <td className="num py-2 pl-4 text-right">{p.accepted}</td>
                        <td className="num py-2 pl-4 text-right">{p.declined}</td>
                        <td className="num py-2 pl-4 text-right text-ink-2">{p.pending}</td>
                        <td className={cx("num py-2 pl-4 text-right", conv === null ? "text-mute" : cx("font-semibold", conv < 0.3 ? "text-rose" : conv < 0.6 ? "text-amber" : "text-green"))}>{conv === null ? "só em aberto" : pct(conv)}</td>
                        <td className="num py-2 pl-4 text-right text-ink-2">{brl0(p.quotedValue)}</td>
                        <td className="num py-2 pl-4 text-right">{brl0(p.acceptedValue)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>

          <Card title="Dentistas" className="mt-4">
            <table className="scroll-x w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-mute">
                  <th className="pb-2 font-medium">Dentista</th>
                  <th className="pb-2 pl-4 text-right font-medium">Propostas</th>
                  <th className="pb-2 pl-4 text-right font-medium">Aprovação</th>
                  <th className="pb-2 pl-4 text-right font-medium">Valor aprovado</th>
                  <th className="pb-2 pl-4 text-right font-medium">Ticket médio</th>
                  <th className="pb-2 pl-4 text-right font-medium">Desconto médio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.dentists.map((d) => (
                  <tr key={d.key}>
                    <td className="py-2 pr-3 font-medium">{d.label}</td>
                    <td className="num py-2 pl-4 text-right">{d.count}</td>
                    <td className="py-2 pl-4 text-right">
                      <Rate s={d} />
                    </td>
                    <td className="num py-2 pl-4 text-right">{brl0(d.acceptedValue)}</td>
                    <td className="num py-2 pl-4 text-right">{d.accepted ? brl0(d.avgTicket) : "–"}</td>
                    <td className="num py-2 pl-4 text-right">{d.avgDiscountPct.toFixed(1).replace(".", ",")}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <p className="mt-4 text-xs text-mute">
            Aprovada = ao menos um item aceito (aceite parcial conta). Aprovação = aprovadas ÷ decididas; propostas ainda abertas ficam fora da taxa. Valores aprovados somam só os itens aceitos, já com o desconto da proposta. Desconto = diferença entre o valor de tabela e o total. Fechamento do procedimento = vendidos ÷ (vendidos + recusados). Com menos de {SMALL} propostas decididas num grupo, trate a taxa como indício, não como conclusão.
          </p>
        </>
      )}
    </div>
  );
}
