import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AUTH_EVENT, ApiError, api, setToken } from "./api";
import type { Clinic, SessionUser } from "./types";

type State = {
  clinic: Clinic | null;
  error: string | null;
  needsLogin: boolean;
  /** null com o login desligado (uso local) */
  user: SessionUser | null;
  /** true = pode gerenciar usuários e biblioteca (admin, ou login desligado) */
  isAdmin: boolean;
  reload: () => Promise<void>;
  logout: () => void;
};
const Ctx = createContext<State>({ clinic: null, error: null, needsLogin: false, user: null, isAdmin: true, reload: async () => {}, logout: () => {} });
export const useClinic = () => useContext(Ctx);

export function ClinicProvider({ children }: { children: ReactNode }) {
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [me, setMe] = useState<{ authEnabled: boolean; user: SessionUser | null } | null>(null);

  const reload = async () => {
    try {
      // /me primeiro: com sessão inválida já cai no login, sem tentar carregar a clínica
      setMe(await api.get<{ authEnabled: boolean; user: SessionUser | null }>("/me"));
      setNeedsLogin(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return setNeedsLogin(true);
      return setError(e instanceof Error ? e.message : "Servidor indisponível");
    }
    try {
      setClinic(await api.get<Clinic>("/clinic"));
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setNeedsLogin(true);
      else setError(e instanceof Error ? e.message : "Falha ao carregar");
    }
  };
  const logout = () => {
    setToken(null);
    window.location.assign("/");
  };

  useEffect(() => {
    void reload();
    const onAuth = () => setNeedsLogin(true);
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, []);

  const user = me?.user ?? null;
  return <Ctx.Provider value={{ clinic, error, needsLogin, user, isAdmin: !me?.authEnabled || user?.role === "admin", reload, logout }}>{children}</Ctx.Provider>;
}
