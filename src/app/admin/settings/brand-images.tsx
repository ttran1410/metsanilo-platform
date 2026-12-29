"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { AdminConfirmDialog } from "../presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import type { MediaItem } from "./storefront-media";

const IMAGES = [{ key: "logo", label: "Logo", help: "In the header of the shop." }, { key: "favicon", label: "Icon", help: "In the browser's tab." }] as const;
type ImageKey = (typeof IMAGES)[number]["key"];
const reason = (error: unknown) => error instanceof AdminRequestError ? error.message : "Check your connection and try again.";

/** The logo and the browser icon. A picture is sent on its own, so it is not part of the page's save button. */
export function BrandImages({ canEdit }: { canEdit: boolean }) {
  const [images, setImages] = useState<Partial<Record<ImageKey, MediaItem | null>>>({});
  const [failure, setFailure] = useState("");
  const [changing, setChanging] = useState<ImageKey | null>(null);
  const [removing, setRemoving] = useState<ImageKey | null>(null);
  const load = useCallback(async () => {
    const answers = await Promise.all(IMAGES.map(({ key }) => adminRequest<MediaItem[]>(`/api/admin/media?pageKey=${key}`).then((items) => [key, items[0] ?? null] as const, () => null)));
    setImages(Object.fromEntries(answers.filter((answer) => answer !== null)));
    setFailure(answers.includes(null) ? "The pictures did not load." : "");
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const labelOf = (key: ImageKey | null) => IMAGES.find((image) => image.key === key)?.label ?? "";
  async function remove(key: ImageKey) {
    try {
      await adminRequest(`/api/admin/media?attachmentId=${encodeURIComponent(images[key]!.attachmentId!)}`, { method: "DELETE" });
      showAdminToast(`${labelOf(key)} removed. The shop shows the leaf again`);
      await load();
    } catch (error) {
      setFailure(`The ${labelOf(key).toLowerCase()} was not removed. ${reason(error)}`);
    }
    setRemoving(null);
  }
  return <section aria-label="Logo and icon">
    <header><h2>Logo and icon</h2><p>Without a picture the shop shows the leaf.</p></header>
    <div className="ui-settings-fields">
      {IMAGES.map(({ key, label, help }) => <div className="ui-settings-image" key={key}>
        <Image src={images[key]?.url ?? "/icon.svg"} alt={images[key] ? `${label} now` : "The leaf"} width={48} height={48} unoptimized />
        <div><h3>{label}</h3><p>{help}</p>{canEdit && images[key] !== undefined && <div className="ui-settings-line"><AdminButton size="small" aria-label={`Change the ${label.toLowerCase()}`} onClick={() => setChanging(key)}>Change</AdminButton>{images[key]?.attachmentId && <AdminButton size="small" kind="quiet" aria-label={`Remove the ${label.toLowerCase()}`} onClick={() => setRemoving(key)}>Remove</AdminButton>}</div>}</div>
      </div>)}
      {failure && <div className="ui-settings-wide"><AdminNote kind="partial-failure" text={failure} onClose={() => setFailure("")} /></div>}
    </div>
    {changing && <ImageDialog imageKey={changing} label={labelOf(changing)} onClose={() => setChanging(null)} onDone={() => { setChanging(null); showAdminToast(`${labelOf(changing)} changed`); void load(); }} />}
    {removing && <AdminConfirmDialog open title={`Remove the ${labelOf(removing).toLowerCase()}?`} description="The shop shows the leaf again. The picture is deleted." confirmLabel="Remove" destructive onCancel={() => setRemoving(null)} onConfirm={() => remove(removing)} />}
  </section>;
}

function ImageDialog({ imageKey, label, onClose, onDone }: { imageKey: ImageKey; label: string; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [altFi, setAltFi] = useState("");
  const [altEn, setAltEn] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const error = !tried ? undefined : !file ? "Choose a picture." : file.size > 2 * 1024 * 1024 ? "The picture is larger than 2 MB." : undefined;
  async function submit() {
    setTried(true);
    if (!file || file.size > 2 * 1024 * 1024) return;
    setBusy(true);
    setFailure("");
    const form = new FormData();
    form.append("pageKey", imageKey);
    form.append("file", file);
    form.append("altFi", altFi.trim() || label);
    form.append("altEn", altEn.trim() || label);
    try {
      await adminRequest("/api/admin/media", { method: "POST", body: form });
      onDone();
    } catch (problem) {
      setFailure(reason(problem));
      setBusy(false);
    }
  }
  return <AdminDialog title={`Change the ${label.toLowerCase()}`} description="The shop shows the new picture at once." busy={busy} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={busy}>Change it</AdminButton>}>
    <AdminField label="Picture" hint="PNG, SVG, WebP, ICO or JPEG, at most 2 MB." error={error}>{(control) => <input {...control} type="file" accept="image/png,image/svg+xml,image/webp,image/x-icon,image/jpeg" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />}</AdminField>
    <AdminField label="What it shows, in Finnish" optional help="Read aloud to people who cannot see the picture.">{(control) => <input {...control} value={altFi} onChange={(event) => setAltFi(event.target.value)} />}</AdminField>
    <AdminField label="What it shows, in English" optional>{(control) => <input {...control} value={altEn} onChange={(event) => setAltEn(event.target.value)} />}</AdminField>
    {failure && <AdminNote kind="blocking-error" title="Not changed." text={failure} />}
  </AdminDialog>;
}
