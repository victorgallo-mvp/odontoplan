import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { cx } from "./ui";

// As imagens ficam atrás do login, então um <img src> direto não funciona:
// baixamos com a sessão e mostramos por URL local. Cache por id na memória.
const cache = new Map<string, Promise<string>>();
const load = (id: string) => {
  let p = cache.get(id);
  if (!p) {
    p = api.blob(`/images/${id}`).then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
};

export function ApiImage({ id, alt, className, onReady }: { id: string; alt: string; className?: string; onReady?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    load(id)
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id]);
  if (failed) return <div className={cx("flex items-center justify-center bg-paper text-xs text-mute", className)}>imagem indisponível</div>;
  if (!src) return <div className={cx("animate-pulse bg-black/5", className)} aria-label="Carregando imagem" />;
  return <img src={src} alt={alt} className={className} onLoad={onReady} />;
}
