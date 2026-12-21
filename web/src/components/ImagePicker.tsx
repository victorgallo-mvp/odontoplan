import { useRef, useState } from "react";
import { api } from "../lib/api";
import { KINDS, KIND_LABEL, prepareImage } from "../lib/presentation";
import type { ImageKind, PatientImage } from "../lib/types";
import { ApiImage } from "./ApiImage";
import { Badge, Input, cx, useToast } from "./ui";

/**
 * Imagens do paciente para a apresentação. Um toque no tipo abre a câmera ou a
 * galeria; o que for enviado já entra selecionado. Tipos sugeridos pelos
 * procedimentos do plano aparecem primeiro, com o selo "Sugerido".
 */
export function ImagePicker({ patientId, images, onImages, selected, onSelected, suggested = [] }: { patientId: string; images: PatientImage[]; onImages: (next: PatientImage[]) => void; selected: string[]; onSelected: (ids: string[]) => void; suggested?: ImageKind[] }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ImageKind>("panoramica");
  const [busy, setBusy] = useState(false);
  const kinds = [...suggested, ...KINDS.filter((k) => !suggested.includes(k))];

  function pick(k: ImageKind) {
    setKind(k);
    input.current?.click();
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const added: PatientImage[] = [];
    try {
      for (const file of [...files]) {
        const blob = await prepareImage(file);
        added.push(await api.upload<PatientImage>(`/patients/${patientId}/images?kind=${kind}`, blob));
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Falha ao enviar a imagem", "error");
    } finally {
      if (added.length) {
        onImages([...images, ...added]);
        onSelected([...selected, ...added.map((i) => i.id)]);
      }
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function patch(img: PatientImage, data: Partial<Pick<PatientImage, "kind" | "caption" | "tooth">>) {
    try {
      const updated = await api.patch<PatientImage>(`/images/${img.id}`, data);
      onImages(images.map((i) => (i.id === img.id ? updated : i)));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Falha ao salvar", "error");
    }
  }

  async function remove(img: PatientImage) {
    if (!window.confirm("Excluir esta imagem do paciente? Ela sai de todas as propostas.")) return;
    try {
      await api.del(`/images/${img.id}`);
      onImages(images.filter((i) => i.id !== img.id));
      onSelected(selected.filter((id) => id !== img.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Falha ao excluir", "error");
    }
  }

  return (
    <div>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
      <div className="flex flex-wrap gap-2">
        {kinds.map((k) => (
          <button key={k} type="button" disabled={busy} onClick={() => pick(k)} className={cx("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs disabled:opacity-50", suggested.includes(k) ? "border-brand/50 bg-brand-soft/60 text-brand-2" : "border-line-2 bg-card text-ink-2 hover:bg-paper")}>
            + {KIND_LABEL[k]}
            {suggested.includes(k) && <span className="rounded bg-brand px-1 text-[10px] font-medium text-white">Sugerido</span>}
          </button>
        ))}
      </div>
      {busy && <p className="mt-2 text-xs text-mute">Enviando…</p>}

      {images.length > 0 && (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {images.map((img) => {
            const on = selected.includes(img.id);
            return (
              <li key={img.id} className={cx("flex gap-3 rounded-lg border p-2", on ? "border-brand/50 bg-brand-soft/30" : "border-line")}>
                <button type="button" onClick={() => onSelected(on ? selected.filter((id) => id !== img.id) : [...selected, img.id])} className="relative h-20 w-24 shrink-0 overflow-hidden rounded-md bg-ink" aria-pressed={on} title={on ? "Tirar da apresentação" : "Incluir na apresentação"}>
                  <ApiImage id={img.id} alt={KIND_LABEL[img.kind]} className="h-full w-full object-cover" />
                  <span className={cx("absolute left-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border text-[11px]", on ? "border-brand bg-brand text-white" : "border-white bg-black/40 text-transparent")}>✓</span>
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <select value={img.kind} onChange={(e) => void patch(img, { kind: e.target.value as ImageKind })} className="h-7 min-w-0 flex-1 rounded-md border border-line-2 bg-card px-1.5 text-xs" aria-label="Tipo da imagem">
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABEL[k]}
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={() => void remove(img)} className="rounded p-1 text-mute hover:bg-rose-soft hover:text-rose" aria-label="Excluir imagem">
                      ✕
                    </button>
                  </div>
                  <Input key={img.caption ?? ""} defaultValue={img.caption ?? ""} placeholder="Legenda (opcional)" maxLength={160} className="h-7 px-2 text-xs" onBlur={(e) => e.target.value.trim() !== (img.caption ?? "") && void patch(img, { caption: e.target.value.trim() || null })} />
                  {img.kind === "periapical" && <Input key={`t${img.tooth ?? ""}`} defaultValue={img.tooth ?? ""} placeholder="Dente (ex.: 16)" maxLength={40} className="h-7 px-2 text-xs" onBlur={(e) => e.target.value.trim() !== (img.tooth ?? "") && void patch(img, { tooth: e.target.value.trim() || null })} />}
                  {!on && <Badge>fora da apresentação</Badge>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
