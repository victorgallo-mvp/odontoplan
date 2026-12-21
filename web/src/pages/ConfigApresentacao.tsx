import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useClinic } from "../lib/clinic";
import { MODE_HINT, MODE_LABEL, OPTION_GROUPS, OPTION_HINT, OPTION_LABEL, prepareImage } from "../lib/presentation";
import type { ClinicDefaults, Mode, ModelCase, OptionKey, Procedure, SessionUser } from "../lib/types";
import { ApiImage } from "../components/ApiImage";
import { Badge, Button, Card, Field, Input, Select, Spinner, cx, useToast } from "../components/ui";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado");

/** Botão que abre o seletor de arquivo, reduz a imagem e envia. */
function UploadButton({ label, path, onDone, disabled }: { label: string; path: string; onDone: () => void; disabled?: boolean }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try {
            await api.upload(path, await prepareImage(file));
            onDone();
          } catch (err) {
            toast(errorText(err), "error");
          } finally {
            setBusy(false);
            if (ref.current) ref.current.value = "";
          }
        }}
      />
      <Button size="sm" onClick={() => ref.current?.click()} disabled={busy || disabled}>
        {busy ? "Enviando…" : label}
      </Button>
    </>
  );
}

// ── Aba "Apresentação" ───────────────────────────────────────────────────────
export function Apresentacao() {
  return (
    <div className="space-y-5">
      <Padrao />
      <Marca />
      <Casos />
      <Explicacoes />
    </div>
  );
}

function Padrao() {
  const { clinic, reload } = useClinic();
  const toast = useToast();
  const [draft, setDraft] = useState<ClinicDefaults | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (clinic && !draft) setDraft(clinic.presentation.defaults);
  }, [clinic, draft]);
  if (!clinic || !draft) return <Spinner />;
  const saved = clinic.presentation.defaults;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  async function save() {
    setSaving(true);
    try {
      await api.put("/presentation/defaults", draft);
      await reload();
      toast("Padrão salvo. Vale para os próximos planos e para os já criados que não foram personalizados.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="O que entra em cada documento" action={<span className="text-xs text-mute">vale para os botões “Orçamento rápido” e “Plano completo”</span>}>
      <div className="grid gap-6 lg:grid-cols-2">
        {(["rapido", "completo"] as Mode[]).map((m) => (
          <div key={m} className="rounded-xl border border-line p-4">
            <div className="text-sm font-semibold">{MODE_LABEL[m]}</div>
            <p className="text-xs text-ink-2">{MODE_HINT[m]}</p>
            <div className="mt-3 space-y-3">
              {OPTION_GROUPS.map((g) => (
                <fieldset key={g.title}>
                  <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-mute">{g.title}</legend>
                  {g.keys.map((k: OptionKey) => (
                    <label key={k} className="flex items-start gap-2 py-0.5 text-sm">
                      <input type="checkbox" className="mt-0.5" checked={draft[m][k]} onChange={(e) => setDraft({ ...draft, [m]: { ...draft[m], [k]: e.target.checked } })} />
                      <span>
                        {OPTION_LABEL[k]}
                        {OPTION_HINT[k] && <span className="block text-xs text-mute">{OPTION_HINT[k]}</span>}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? "Salvando…" : dirty ? "Salvar padrão" : "Salvo"}
        </Button>
        <Button variant="ghost" onClick={() => setDraft(clinic.presentation.recommended)} disabled={JSON.stringify(draft) === JSON.stringify(clinic.presentation.recommended)}>
          Restaurar recomendado
        </Button>
        <span className="text-xs text-mute">Seção sem dado no plano (sem imagem, sem dente marcado) não é gerada, mesmo marcada aqui.</span>
      </div>
    </Card>
  );
}

function Marca() {
  const { clinic, reload, isAdmin } = useClinic();
  const toast = useToast();
  const [color, setColor] = useState<string | null>(null);
  if (!clinic) return null;
  const current = color ?? clinic.primaryColor;

  async function saveColor() {
    try {
      await api.patch("/library/brand", { primaryColor: current });
      await reload();
      setColor(null);
      toast("Cor atualizada");
    } catch (e) {
      toast(errorText(e), "error");
    }
  }
  async function removeLogo() {
    try {
      await api.del("/library/logo");
      await reload();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  return (
    <Card title="Marca da clínica">
      <div className="flex flex-wrap items-center gap-x-10 gap-y-5">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-40 items-center justify-center rounded-lg border border-line bg-paper p-2">
            {clinic.settings.logoImageId ? <ApiImage id={clinic.settings.logoImageId} alt="Logo da clínica" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-mute">sem logo</span>}
          </div>
          <div className="flex flex-col gap-2">
            <UploadButton label={clinic.settings.logoImageId ? "Trocar logo" : "Enviar logo"} path="/library/logo" onDone={() => void reload()} disabled={!isAdmin} />
            {clinic.settings.logoImageId && (
              <Button size="sm" variant="ghost" onClick={() => void removeLogo()} disabled={!isAdmin}>
                Remover
              </Button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-3 text-sm">
            <input type="color" value={current} onChange={(e) => setColor(e.target.value)} className="h-10 w-14 cursor-pointer rounded border border-line-2 bg-card p-1" aria-label="Cor principal" disabled={!isAdmin} />
            <span>
              Cor principal
              <span className="block text-xs text-mute">Títulos, destaques e o total do plano.</span>
            </span>
          </label>
          {color && color !== clinic.primaryColor && (
            <Button size="sm" variant="primary" onClick={() => void saveColor()}>
              Salvar cor
            </Button>
          )}
        </div>
      </div>
      {!isAdmin && <p className="mt-3 text-xs text-mute">Só administradores alteram a marca.</p>}
    </Card>
  );
}

function Casos() {
  const { isAdmin } = useClinic();
  const toast = useToast();
  const [data, setData] = useState<{ treatments: { key: string; label: string }[]; cases: ModelCase[] } | null>(null);
  const [form, setForm] = useState({ title: "", treatment: "implante", description: "", consent: false });
  const [busy, setBusy] = useState(false);
  const load = () => api.get<typeof data & object>("/library/cases").then(setData);
  useEffect(() => {
    load().catch((e) => toast(errorText(e), "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!data) return <Spinner />;
  const labelOf = (key: string) => data.treatments.find((t) => t.key === key)?.label ?? key;

  async function create() {
    setBusy(true);
    try {
      await api.post("/library/cases", { ...form, description: form.description.trim() || null });
      setForm({ title: "", treatment: form.treatment, description: "", consent: false });
      await load();
      toast("Caso criado. Envie as fotos de antes e depois.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  }
  async function patch(c: ModelCase, body: Partial<ModelCase>) {
    try {
      await api.patch(`/library/cases/${c.id}`, body);
      await load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }
  async function remove(c: ModelCase) {
    if (!window.confirm(`Excluir o caso “${c.title}” e as fotos dele?`)) return;
    try {
      await api.del(`/library/cases/${c.id}`);
      await load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  return (
    <Card title="Casos modelo (antes e depois)" action={<span className="text-xs text-mute">entram sozinhos quando o plano tem o mesmo tipo de tratamento</span>}>
      {data.cases.length === 0 && <p className="mb-4 text-sm text-ink-2">Nenhum caso ainda. Cadastre um resultado da clínica por tipo de tratamento: quando um plano tiver implante, por exemplo, o caso de implante aparece na apresentação sem nenhum clique.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.cases.map((c) => (
          <div key={c.id} className={cx("rounded-xl border border-line p-3", !c.active && "opacity-60")}>
            <div className="grid grid-cols-2 gap-3">
              {(["before", "after"] as const).map((slot) => {
                const id = slot === "before" ? c.beforeImageId : c.afterImageId;
                return (
                  <div key={slot}>
                    <div className="flex h-32 items-center justify-center overflow-hidden rounded-lg bg-paper">{id ? <ApiImage id={id} alt={slot === "before" ? "Antes" : "Depois"} className="h-full w-full object-contain" /> : <span className="text-xs text-mute">sem foto</span>}</div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">{slot === "before" ? "Antes" : "Depois"}</span>
                      <UploadButton label={id ? "Trocar" : "Enviar"} path={`/library/cases/${c.id}/image?slot=${slot}`} onDone={() => void load()} disabled={!isAdmin} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <strong className="text-sm">{c.title}</strong>
              <Badge tone="brand">{labelOf(c.treatment)}</Badge>
              {!c.beforeImageId && !c.afterImageId && <Badge tone="amber">sem fotos: não aparece</Badge>}
            </div>
            {c.description && <p className="mt-1 text-xs text-ink-2">{c.description}</p>}
            <div className="mt-2 flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-ink-2">
                <input type="checkbox" checked={c.active} disabled={!isAdmin} onChange={(e) => void patch(c, { active: e.target.checked })} />
                Usar nas apresentações
              </label>
              <Button size="sm" variant="ghost" className="text-rose" onClick={() => void remove(c)} disabled={!isAdmin}>
                Excluir
              </Button>
            </div>
          </div>
        ))}
      </div>

      {isAdmin && (
        <div className="mt-5 rounded-xl bg-paper p-4">
          <div className="text-sm font-semibold">Novo caso</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Título">
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="ex.: Implante unitário na região anterior" maxLength={80} />
            </Field>
            <Field label="Tipo de tratamento">
              <Select value={form.treatment} onChange={(e) => setForm({ ...form, treatment: e.target.value })}>
                {data.treatments.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Descrição curta (opcional)" className="mt-3">
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="ex.: tratamento concluído em 4 meses" maxLength={300} />
          </Field>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
            <span>
              A clínica tem autorização por escrito deste paciente para usar as fotos em apresentações.
              <span className="block text-xs text-mute">Sem essa confirmação o caso não é criado. Evite fotos que identifiquem o rosto, a menos que a autorização cubra isso.</span>
            </span>
          </label>
          <Button variant="primary" size="sm" className="mt-3" disabled={busy || form.title.trim().length < 2 || !form.consent} onClick={() => void create()}>
            Criar caso
          </Button>
        </div>
      )}
    </Card>
  );
}

function Explicacoes() {
  const toast = useToast();
  const [rows, setRows] = useState<Procedure[] | null>(null);
  const [q, setQ] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  useEffect(() => {
    api.get<Procedure[]>("/procedures").then(setRows).catch((e) => toast(errorText(e), "error"));
  }, [toast]);
  if (!rows) return <Spinner />;
  const missing = rows.filter((p) => !p.description?.trim() && !p.defaultExplanation).length;
  const list = rows.filter((p) => (!q || p.name.toLowerCase().includes(q.toLowerCase())) && (!onlyMissing || (!p.description?.trim() && !p.defaultExplanation)));

  async function save(p: Procedure, text: string) {
    try {
      const updated = await api.patch<Procedure>(`/procedures/${p.id}`, { description: text.trim() || null });
      setRows((rs) => rs?.map((r) => (r.id === p.id ? { ...r, description: updated.description } : r)) ?? null);
    } catch (e) {
      toast(errorText(e), "error");
    }
  }

  return (
    <Card title="Explicação simples de cada procedimento" action={missing > 0 ? <Badge tone="amber">{missing} sem explicação</Badge> : <Badge tone="green">todos com explicação</Badge>}>
      <p className="-mt-2 mb-3 text-xs text-ink-2">É o texto que o paciente lê embaixo do nome do procedimento. Em branco, o app usa um texto padrão conforme o tipo de tratamento (mostrado em cinza). Escreva o seu para substituir.</p>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input placeholder="Buscar procedimento…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 w-64 max-sm:w-full" />
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          Só os que ficam sem explicação
        </label>
      </div>
      <ul className="max-h-[520px] divide-y divide-line overflow-y-auto pr-1">
        {list.map((p) => (
          <li key={p.id} className="grid gap-2 py-3 md:grid-cols-[260px_1fr]">
            <div>
              <div className="text-sm font-medium">{p.name}</div>
              <div className="text-xs text-mute">{p.description?.trim() ? "texto da clínica" : p.defaultExplanation ? "usando o texto padrão" : "sem explicação no documento"}</div>
            </div>
            <textarea key={p.description ?? ""} defaultValue={p.description ?? ""} placeholder={p.defaultExplanation || "Explique em uma ou duas frases o que é feito e para que serve."} maxLength={500} rows={2} aria-label={`Explicação de ${p.name}`} className="w-full rounded-lg border border-line-2 bg-card px-3 py-2 text-sm placeholder:text-mute focus:border-brand" onBlur={(e) => e.target.value.trim() !== (p.description ?? "").trim() && void save(p, e.target.value)} />
          </li>
        ))}
        {list.length === 0 && <li className="py-6 text-center text-sm text-mute">Nenhum procedimento neste filtro.</li>}
      </ul>
    </Card>
  );
}

// ── Aba "Usuários" ───────────────────────────────────────────────────────────
type UserRow = SessionUser & { active: boolean; lastLoginAt: string | null };

export function Usuarios() {
  const { user, isAdmin, logout } = useClinic();
  const toast = useToast();
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "membro" as "admin" | "membro" });
  const [mine, setMine] = useState({ current: "", password: "" });
  const [busy, setBusy] = useState(false);
  const load = () => api.get<UserRow[]>("/users").then(setRows);
  useEffect(() => {
    if (isAdmin) load().catch((e) => toast(errorText(e), "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  if (!user) return <p className="rounded-xl border border-dashed border-line-2 p-6 text-sm text-ink-2">O login está desligado neste ambiente (uso local). Em produção, cada pessoa entra com o próprio e-mail e senha, e os usuários são gerenciados aqui.</p>;

  async function create() {
    setBusy(true);
    try {
      await api.post("/users", form);
      setForm({ name: "", email: "", password: "", role: "membro" });
      await load();
      toast("Usuário criado. Passe a senha provisória para a pessoa.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  }
  async function patch(u: UserRow, body: Record<string, unknown>, done?: string) {
    try {
      await api.patch(`/users/${u.id}`, body);
      await load();
      if (done) toast(done);
    } catch (e) {
      toast(errorText(e), "error");
    }
  }
  async function changeMine() {
    setBusy(true);
    try {
      await api.post("/me/password", mine);
      toast("Senha alterada. Entre de novo com a senha nova.");
      setTimeout(logout, 1200);
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      {isAdmin ? (
        <Card title="Equipe">
          {!rows ? (
            <Spinner />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((u) => (
                <li key={u.id} className={cx("flex flex-wrap items-center gap-3 py-3", !u.active && "opacity-55")}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">
                      {u.name} {u.id === user.id && <span className="text-xs font-normal text-mute">(você)</span>}
                    </div>
                    <div className="truncate text-xs text-mute">
                      {u.email} · {u.lastLoginAt ? `último acesso ${new Date(u.lastLoginAt).toLocaleDateString("pt-BR")}` : "nunca entrou"}
                    </div>
                  </div>
                  <Select value={u.role} onChange={(e) => void patch(u, { role: e.target.value })} className="h-9 w-40 text-[13px]" aria-label={`Papel de ${u.name}`}>
                    <option value="membro">Membro</option>
                    <option value="admin">Administrador</option>
                  </Select>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const password = window.prompt(`Nova senha provisória para ${u.name} (ao menos 8 caracteres):`);
                      if (password) void patch(u, { password }, "Senha redefinida");
                    }}
                  >
                    Redefinir senha
                  </Button>
                  <Button size="sm" variant="ghost" className={u.active ? "text-rose" : ""} onClick={() => void patch(u, { active: !u.active }, u.active ? "Acesso bloqueado" : "Acesso liberado")}>
                    {u.active ? "Bloquear" : "Liberar"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 rounded-xl bg-paper p-4">
            <div className="text-sm font-semibold">Novo usuário</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Nome">
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="off" />
              </Field>
              <Field label="E-mail">
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" />
              </Field>
              <Field label="Senha provisória" hint="Ao menos 8 caracteres. A pessoa troca depois.">
                <Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
              </Field>
              <Field label="Papel" hint="Administrador gerencia usuários, marca e casos modelo.">
                <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "admin" | "membro" })}>
                  <option value="membro">Membro</option>
                  <option value="admin">Administrador</option>
                </Select>
              </Field>
            </div>
            <Button variant="primary" size="sm" className="mt-3" disabled={busy || form.name.trim().length < 2 || !form.email || form.password.length < 8} onClick={() => void create()}>
              Criar usuário
            </Button>
          </div>
        </Card>
      ) : (
        <p className="rounded-xl border border-dashed border-line-2 p-6 text-sm text-ink-2">Só administradores gerenciam a equipe. Você pode trocar a sua senha ao lado.</p>
      )}

      <Card title="Minha senha" className="lg:self-start">
        <Field label="Senha atual">
          <Input type="password" value={mine.current} onChange={(e) => setMine({ ...mine, current: e.target.value })} autoComplete="current-password" />
        </Field>
        <Field label="Nova senha" className="mt-3" hint="Ao menos 8 caracteres.">
          <Input type="password" value={mine.password} onChange={(e) => setMine({ ...mine, password: e.target.value })} autoComplete="new-password" />
        </Field>
        <Button variant="primary" size="sm" className="mt-4" disabled={busy || !mine.current || mine.password.length < 8} onClick={() => void changeMine()}>
          Trocar senha
        </Button>
      </Card>
    </div>
  );
}
