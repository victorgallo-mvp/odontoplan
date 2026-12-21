import { api } from "../lib/api";
import { useClinic } from "../lib/clinic";
import { MODE_HINT, MODE_LABEL, OPTION_GROUPS, OPTION_HINT, OPTION_LABEL, planSections, unavailable, type DocContext } from "../lib/presentation";
import type { ClinicDefaults, Mode, OptionKey, Toggles } from "../lib/types";
import { Button, cx, useToast } from "./ui";

/**
 * "Personalizar": escolhe o modo e o que entra na apresentação. Tudo opcional:
 * os botões de gerar usam o padrão da clínica sem passar por aqui. Opção sem
 * dado no plano fica desativada (não existe página em branco). A prévia lista as
 * páginas que vão sair, na ordem.
 */
export function GenerateOptions({ mode, onMode, toggles, onToggles, ctx, children, onSavedDefault }: { mode: Mode; onMode: (m: Mode) => void; toggles: Toggles; onToggles: (t: Toggles) => void; ctx: DocContext; children?: React.ReactNode; /** chamado depois de gravar o padrão da clínica (ex.: aplicar no documento aberto) */ onSavedDefault?: () => void }) {
  const { clinic, reload } = useClinic();
  const toast = useToast();
  const defaults = clinic?.presentation.defaults;
  const recommended = clinic?.presentation.recommended;
  const sections = planSections(mode, toggles, ctx);
  const pages = sections.reduce((s, x) => s + x.pages, 0);
  const sameAs = (other?: Toggles) => !!other && (Object.keys(toggles) as OptionKey[]).every((k) => toggles[k] === other[k]);

  async function saveDefault() {
    if (!defaults) return;
    try {
      await api.put<{ defaults: ClinicDefaults }>("/presentation/defaults", { ...defaults, [mode]: toggles });
      await reload();
      toast(`Padrão do “${MODE_LABEL[mode]}” salvo. Vale para os próximos planos e para os que não foram personalizados.`);
      onSavedDefault?.();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Falha ao salvar", "error");
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de documento">
          {(["rapido", "completo"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onMode(m)} className={cx("rounded-lg border p-3 text-left", mode === m ? "border-brand bg-brand-soft/60" : "border-line hover:border-line-2")}>
              <div className="text-sm font-semibold">{MODE_LABEL[m]}</div>
              <div className="mt-0.5 text-xs text-ink-2">{MODE_HINT[m]}</div>
            </button>
          ))}
        </div>

        <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {OPTION_GROUPS.map((g) => (
            <fieldset key={g.title}>
              <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-mute">{g.title}</legend>
              <div className="space-y-1.5">
                {g.keys.map((k) => {
                  const why = unavailable(k, ctx);
                  return (
                    <label key={k} className={cx("flex items-start gap-2 text-sm", why && "text-mute")}>
                      <input type="checkbox" className="mt-0.5" checked={toggles[k] && !why} disabled={!!why} onChange={(e) => onToggles({ ...toggles, [k]: e.target.checked })} />
                      <span>
                        {OPTION_LABEL[k]}
                        {(why || OPTION_HINT[k]) && <span className="block text-xs text-mute">{why ?? OPTION_HINT[k]}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>

        {children && <div className="mt-5 border-t border-line pt-4">{children}</div>}
      </div>

      <aside className="rounded-lg bg-paper p-4 lg:self-start">
        <div className="text-xs font-semibold uppercase tracking-wide text-mute">O que vai sair</div>
        <ol className="mt-2 space-y-1.5 text-sm">
          {sections.map((s, i) => (
            <li key={s.key} className="flex items-baseline justify-between gap-2">
              <span>
                <span className="num mr-1.5 text-mute">{i + 1}.</span>
                {s.label}
              </span>
              <span className="num shrink-0 text-xs text-mute">{s.pages} pág.</span>
            </li>
          ))}
        </ol>
        <div className="mt-3 border-t border-line pt-2 text-sm font-medium">
          cerca de {pages} {pages === 1 ? "página" : "páginas"}
        </div>
        <p className="mt-3 text-xs text-ink-2">{sameAs(defaults?.[mode]) ? "Igual ao padrão da clínica." : "Diferente do padrão da clínica: vale só para este plano, a não ser que você salve como padrão."}</p>
        <div className="mt-2 flex flex-col gap-2">
          {!sameAs(defaults?.[mode]) && (
            <>
              <Button size="sm" onClick={() => void saveDefault()} title="Este plano e os próximos neste modo passam a sair assim">
                Salvar como padrão da clínica
              </Button>
              <Button size="sm" variant="ghost" onClick={() => defaults && onToggles(defaults[mode])}>
                Voltar ao padrão da clínica
              </Button>
            </>
          )}
          {!sameAs(recommended?.[mode]) && (
            <Button size="sm" variant="ghost" onClick={() => recommended && onToggles(recommended[mode])}>
              Usar o recomendado
            </Button>
          )}
        </div>
      </aside>
    </div>
  );
}
