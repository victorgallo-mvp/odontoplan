import { Route, Routes } from "react-router-dom";
import Shell from "./components/Shell";
import { ToastProvider } from "./components/ui";
import { useEffect, useState } from "react";
import { api, setToken } from "./lib/api";
import { ClinicProvider, useClinic } from "./lib/clinic";
import { Button, Field, Input } from "./components/ui";
import Dashboard from "./pages/Dashboard";
import NovoPlano from "./pages/NovoPlano";
import Kanban from "./pages/Kanban";
import Risco from "./pages/Risco";
import Proposta from "./pages/Proposta";
import Precificacao from "./pages/Precificacao";
import Configuracoes from "./pages/Configuracoes";
import Relatorios from "./pages/Relatorios";

type Health = { setup?: boolean };

/**
 * Entrada no app. Com usuários cadastrados: e-mail e senha. No primeiro acesso
 * (nenhum usuário ainda), a senha de instalação libera a criação do administrador.
 */
function Login() {
  const { reload } = useClinic();
  const [setup, setSetup] = useState<boolean | null>(null);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Health>("/health").then((h) => setSetup(!!h.setup)).catch(() => setSetup(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (setupToken) {
        const r = await api.post<{ token: string }>("/setup", { setupToken, ...form });
        setToken(r.token);
        await reload();
      } else {
        const r = await api.post<{ token?: string; setup?: boolean; setupToken?: string }>("/login", setup ? { password: form.password } : { email: form.email, password: form.password });
        if (r.setup && r.setupToken) {
          setSetupToken(r.setupToken);
          setForm({ name: "", email: "", password: "" });
        } else {
          setToken(r.token ?? null);
          await reload();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível entrar");
    } finally {
      setBusy(false);
    }
  }

  const creating = !!setupToken;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={submit} className="card w-full max-w-sm p-8">
        <h1 className="text-lg font-semibold">OdontoPlan</h1>
        <p className="mt-1 text-sm text-ink-2">
          {creating
            ? "Crie o seu usuário de administrador. Depois você cadastra a equipe em Configurações."
            : setup
              ? "Primeiro acesso: digite a senha de instalação para criar o administrador."
              : "Entre com o seu e-mail e senha."}
        </p>
        {creating && (
          <Field label="Seu nome" className="mt-5">
            <Input autoFocus autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
        )}
        {(creating || setup === false) && (
          <Field label="E-mail" className={creating ? "mt-3" : "mt-5"}>
            <Input type="email" autoFocus={!creating} autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
        )}
        <Field label={creating ? "Crie uma senha" : setup ? "Senha de instalação" : "Senha"} className={creating || setup === false ? "mt-3" : "mt-5"} hint={creating ? "Ao menos 8 caracteres." : undefined}>
          <Input type="password" autoFocus={!!setup && !creating} autoComplete={creating ? "new-password" : "current-password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        {error && (
          <p className="mt-2 text-sm text-rose" role="alert">
            {error}
          </p>
        )}
        <Button variant="primary" className="mt-5 w-full" disabled={busy || setup === null || !form.password || (creating && (!form.name || !form.email)) || (setup === false && !form.email)}>
          {busy ? "Aguarde…" : creating ? "Criar administrador e entrar" : setup ? "Continuar" : "Entrar"}
        </Button>
      </form>
    </main>
  );
}

/** Banco vazio: com Clinicorp configurado oferece a primeira importação; senão, o seed. */
function EmptyDatabase({ error }: { error: string }) {
  const { reload } = useClinic();
  const [clinicorp, setClinicorp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ clinicorp?: boolean }>("/health").then((h) => setClinicorp(!!h.clinicorp)).catch(() => {});
  }, []);
  async function firstSync() {
    setBusy(true);
    setFailure(null);
    try {
      await api.post("/sync?days=90");
      await reload();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Falha ao sincronizar");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="card max-w-md p-8">
        <h1 className="text-lg font-semibold">Banco vazio</h1>
        {clinicorp ? (
          <>
            <p className="mt-2 text-sm text-ink-2">O Clinicorp está configurado, mas nada foi importado ainda. A primeira importação traz os últimos 90 dias (cerca de 15 das 25 requisições por hora da cota).</p>
            <Button variant="primary" className="mt-5" onClick={() => void firstSync()} disabled={busy}>
              {busy ? "Importando…" : "Importar do Clinicorp"}
            </Button>
            {failure && <p className="mt-3 text-sm text-rose">{failure}</p>}
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-ink-2">{error}</p>
            <pre className="mt-4 rounded-lg bg-paper p-3 text-sm">npm run seed</pre>
          </>
        )}
      </div>
    </main>
  );
}

function SeedGate({ children }: { children: React.ReactNode }) {
  const { error, needsLogin } = useClinic();
  if (needsLogin) return <Login />;
  if (error) return <EmptyDatabase error={error} />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ClinicProvider>
      <ToastProvider>
        <SeedGate>
          <Routes>
            <Route path="/propostas/:id" element={<Proposta />} />
            <Route element={<Shell />}>
              <Route index element={<Dashboard />} />
              <Route path="novo-plano" element={<NovoPlano />} />
              <Route path="propostas" element={<Kanban />} />
              <Route path="risco" element={<Risco />} />
              <Route path="precificacao" element={<Precificacao />} />
              <Route path="relatorios" element={<Relatorios />} />
              <Route path="configuracoes" element={<Configuracoes />} />
            </Route>
          </Routes>
        </SeedGate>
      </ToastProvider>
    </ClinicProvider>
  );
}
