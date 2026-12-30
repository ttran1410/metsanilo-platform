"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Trash2, Upload } from "lucide-react";
import { AdminConfirmDialog } from "../presentation";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { PhotoDialog } from "./photo-dialog";
import { PICTURE_TYPES, usePhoto } from "./photo-file";
import { loadPagePhoto, photoFailure, removePhoto, sendPhoto, type Photo } from "./photo-requests";
import "./photos.css";

/** The browser icon, the banner, How it works and About us wait until the shop shows their pictures (#953). */
const PLACES = [
  { key: "logo", label: "Logo", help: "At the top of How it works and About us", texts: { altFi: "Logo", altEn: "Logo" } },
] as const;
type Place = (typeof PLACES)[number];

/** The pictures of the shop itself, on Storefront photos and in Settings. Each change happens at once. */
export function ShopPhotos({ canEdit }: { canEdit: boolean }) {
  // A picture that is loading or did not load has no entry, and `null` says that the shop has none.
  const [photos, setPhotos] = useState<Partial<Record<Place["key"], Photo | null>>>({});
  const [notLoaded, setNotLoaded] = useState(false);
  const [failure, setFailure] = useState("");
  const [place, setPlace] = useState<Place>(PLACES[0]);
  const [removing, setRemoving] = useState<Place | null>(null);
  const { photo, problem, reading, read, clear } = usePhoto(PICTURE_TYPES);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const load = useCallback(async () => {
    const answers = await Promise.all(PLACES.map(({ key }) => loadPagePhoto(key).then((found) => [key, found] as const, () => [key, undefined] as const)));
    setPhotos(Object.fromEntries(answers));
    setNotLoaded(answers.some(([, found]) => found === undefined));
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  async function remove({ key, label }: Place) {
    setFailure("");
    try {
      await removePhoto(photos[key]!.attachmentId);
      showAdminToast(`${label} removed. The shop shows the leaf again`);
    } catch (error) {
      setFailure(photoFailure(error));
    }
    await load();
    setRemoving(null);
    // The bin goes away with the picture.
    setTimeout(() => list.current?.querySelector<HTMLElement>(`[data-place="${key}"] button`)?.focus());
  }
  const now = photos[place.key];
  return <div className="ui-shop-photos">
    {notLoaded && <AdminNote kind="blocking-error" title="The pictures did not load." text="Check your connection." action={<AdminButton size="small" onClick={() => void load()}>Try again</AdminButton>} />}
    {failure && <AdminNote kind="partial-failure" title="Not removed." text={failure} onClose={() => setFailure("")} />}
    {!photo && problem && <AdminNote kind="blocking-error" title={problem.title} text={problem.text} />}
    <ul ref={list}>{PLACES.map((one) => {
      const { key, label, help } = one;
      const current = photos[key];
      return <li key={key} data-place={key}>
        {current ? <Image src={current.url} alt={`${label} now`} width={132} height={72} unoptimized />
          : current === undefined ? notLoaded ? <span className="ui-shop-photos-leaf">Not loaded</span> : <span className="ui-shop-photos-leaf" data-loading="" role="status"><span className="sr-only">Loading the {label.toLowerCase()}</span></span>
          : <span className="ui-shop-photos-leaf" role="img" aria-label="The leaf"><span className="admin-brand-mark"><i /><i /><i /></span></span>}
        <div><h3>{label}</h3><p>{help}</p></div>
        {canEdit && current !== undefined && <span>
          <AdminButton icon={<Upload aria-hidden="true" />} aria-label={`Replace the ${label.toLowerCase()}`} aria-disabled={reading || undefined} onClick={() => { if (reading) return; setPlace(one); input.current?.click(); }}>Replace</AdminButton>
          {current && <AdminIconButton kind="quiet" label={`Remove the ${label.toLowerCase()}`} icon={<Trash2 aria-hidden="true" />} onClick={() => setRemoving(one)} />}
        </span>}
      </li>;
    })}</ul>
    {canEdit && <input ref={input} type="file" hidden aria-label="Choose a picture" accept={PICTURE_TYPES.join()} onChange={(event) => { void read([...event.target.files ?? []]); event.target.value = ""; }} />}
    {photo && <PhotoDialog title={`Replace the ${place.label.toLowerCase()}?`} description={photo.name} url={photo.url} whole start={now ? { altFi: now.altFi, altEn: now.altEn } : place.texts} confirm="Replace" failed="The picture was not sent." onClose={clear} onSend={async (texts) => {
      await sendPhoto({ pageKey: place.key }, photo.file, texts);
      clear();
      showAdminToast(`${place.label} replaced`);
      await load();
    }} />}
    {removing && <AdminConfirmDialog open title={`Remove the ${removing.label.toLowerCase()}?`} description="The shop shows the leaf again. The picture is deleted." confirmLabel="Remove" cancelLabel="Keep it" destructive onCancel={() => setRemoving(null)} onConfirm={() => remove(removing)} />}
  </div>;
}
