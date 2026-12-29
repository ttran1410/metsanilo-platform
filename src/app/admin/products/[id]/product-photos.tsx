"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowRight, Camera, ImagePlus, Images, Pencil, Star, Trash2, Upload } from "lucide-react";
import { MEDIA_MAX_PER_PRODUCT } from "@/lib/media-limits";
import type { Permission } from "@/lib/permissions";
import { PhotoDialog } from "../../media/photo-dialog";
import { PHOTO_TYPES, usePhoto } from "../../media/photo-file";
import { isUnanswered, loadProductPhotos, makePhotoMain, photoFailure, removePhoto, reorderPhotos, savePhotoTexts, sendPhoto, type Photo, type PhotoTexts } from "../../media/photo-requests";
import { AdminConfirmDialog, AdminDialog } from "../../presentation";
import { AdminBadge, AdminButton, AdminIconButton } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import type { ProductDetail } from "../product-presentation";
import { productsChanged } from "../product-requests";
import { Card } from "./product-sections";
import "../../media/photos.css";

/** Photos of a product. Each change happens at once and leaves the unsaved fields of the page alone. */
export function PhotosSection({ product: { product, media }, needs, canEdit, phone, barTaken, load }: {
  product: ProductDetail; needs: Permission | false; canEdit: boolean; phone: boolean;
  /** The save button of the page is at the bottom of the phone. */
  barTaken: boolean;
  load: () => Promise<unknown>;
}) {
  const { photo, problem, reading, read, clear } = usePhoto(PHOTO_TYPES);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "text" | "remove"; item: Photo } | null>(null);
  const [replacement, setReplacement] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const section = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  /** The phone's last way to a photo, for "Take again". */
  const [taken, setTaken] = useState(false);
  /** The photos there were before a send without an answer, so the next try does not add the photo twice. */
  const before = useRef<string[] | null>(null);
  const room = MEDIA_MAX_PER_PRODUCT - media.length;

  /** Changing the order or the main photo moves the button that was pressed. */
  function focusOn(...selectors: string[]) {
    setTimeout(() => {
      const found = selectors.map((selector) => section.current?.querySelector<HTMLElement>(selector)).find(Boolean);
      (found ?? document.querySelector<HTMLElement>("#product-photos h2"))?.focus();
    });
  }
  async function run(action: () => Promise<unknown>, done: string, title: string) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try { await action(); showAdminToast(done); } catch (error) { setFailure({ title, text: photoFailure(error) }); }
    // The next step starts from what the shop has now.
    await load().catch(() => undefined);
    setBusy(false);
  }
  async function move(index: number, step: -1 | 1) {
    const ids = media.map(({ attachmentId }) => attachmentId);
    const [id] = ids.splice(index, 1);
    ids.splice(index + step, 0, id);
    await run(() => reorderPhotos(ids), `Photo moved to place ${index + step + 1} of ${ids.length}`, "The photo did not move.");
    focusOn(`[data-photo="${id}"] [data-step="${step}"]:not(:disabled)`, `[data-photo="${id}"] [data-step]:not(:disabled)`);
  }
  async function makeMain(id: string) {
    await run(() => makePhotoMain(id), "Main photo changed", "The main photo did not change.");
    focusOn(`[data-photo="${id}"] [data-main]`, `[data-photo="${id}"] [data-edit]`);
  }
  async function add(texts: PhotoTexts) {
    const { file } = photo!;
    const known = before.current;
    const arrived = known !== null && (await loadProductPhotos(product.id)).some(({ attachmentId, sizeBytes }) => !known.includes(attachmentId) && sizeBytes === file.size);
    if (!arrived) {
      try {
        await sendPhoto({ productId: product.id }, file, texts);
      } catch (error) {
        before.current = isUnanswered(error) ? known ?? media.map(({ attachmentId }) => attachmentId) : null;
        throw error;
      }
    }
    closeNew();
    showAdminToast("Photo added");
    productsChanged();
    if (room === 1) focusOn();
  }
  function closeNew() {
    before.current = null;
    clear();
  }
  const others = dialog ? media.filter(({ attachmentId }) => attachmentId !== dialog.item.attachmentId) : [];
  const replaces = dialog?.kind === "remove" && dialog.item.isPrimary && others.length > 0;
  async function remove({ attachmentId }: Photo) {
    setFailure(null);
    try {
      await removePhoto(attachmentId, replaces ? replacement : undefined);
      showAdminToast(replaces ? "Photo removed. The main photo is a new one" : "Photo removed");
    } catch (error) {
      setFailure({ title: "The photo was not removed.", text: photoFailure(error) });
    }
    productsChanged();
    setDialog(null);
    focusOn();
  }
  function choose(input: HTMLInputElement | null) {
    setTaken(input === camera.current);
    setChoosing(false);
    input?.click();
  }
  const picker = (ref: typeof files, label: string, capture?: "environment") => <input ref={ref} type="file" hidden aria-label={label} accept={PHOTO_TYPES.join()} capture={capture} onChange={(event) => { setFailure(null); void read([...event.target.files ?? []]); event.target.value = ""; }} />;

  return <Card id="photos" title="Photos" needs={needs}>
    <div className="ui-photos" ref={section}>
      {(!phone || media.length > 0) && <p className="ui-photos-about">Up to {MEDIA_MAX_PER_PRODUCT}. The main photo shows in the shop list.</p>}
      {failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />}
      {!photo && problem && <AdminNote kind="blocking-error" title={problem.title} text={problem.text} />}
      <div className="ui-photos-row" data-beside={!phone && (media.length === 1 || media.length === 2) ? media.length : undefined}>
        {media.length > 0 && <ul className="ui-photos-list">{media.map((item, index) => {
          const { attachmentId, url, altEn, altFi, isPrimary } = item;
          const name = `photo ${index + 1}`;
          return <li key={attachmentId} data-photo={attachmentId}>
            <div>
              <Image src={url} alt={altEn || altFi} width={640} height={450} unoptimized />
              {isPrimary ? <AdminBadge tone="good" icon={<Star aria-hidden="true" />}>Main photo</AdminBadge>
                : canEdit && <AdminButton size="small" data-main aria-label={`Make main: ${name}`} aria-disabled={busy || undefined} onClick={() => void makeMain(attachmentId)}>Make main</AdminButton>}
            </div>
            <p>{altEn || altFi}</p>
            {canEdit && <span>
              {media.length > 1 && <>
                <AdminIconButton size="small" data-step="-1" label={`Move ${name} left`} icon={<ArrowLeft aria-hidden="true" />} disabled={index === 0} aria-disabled={busy || undefined} onClick={() => void move(index, -1)} />
                <AdminIconButton size="small" data-step="1" label={`Move ${name} right`} icon={<ArrowRight aria-hidden="true" />} disabled={index === media.length - 1} aria-disabled={busy || undefined} onClick={() => void move(index, 1)} />
              </>}
              <i />
              <AdminIconButton kind="quiet" size="small" data-edit label={`Edit the text of ${name}`} icon={<Pencil aria-hidden="true" />} onClick={() => setDialog({ kind: "text", item })} />
              <AdminIconButton kind="quiet" size="small" label={`Remove ${name}`} icon={<Trash2 aria-hidden="true" />} onClick={() => { setReplacement(media.find((other) => other !== item)?.attachmentId ?? ""); setDialog({ kind: "remove", item }); }} />
            </span>}
          </li>;
        })}</ul>}
        {canEdit && !phone && room > 0 && <div className="ui-photos-drop" data-over={over || undefined} data-empty={media.length === 0 || undefined}
          onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); setFailure(null); void read([...event.dataTransfer.files]); }}>
          <ImagePlus aria-hidden="true" />
          <strong>{media.length === 0 ? "Drop a photo here" : `Add ${room} more ${room === 1 ? "photo" : "photos"}`}</strong>
          <p role="status">{reading ? "Getting the photo ready…" : "JPG, PNG or WebP. Large photos are made smaller for you."}</p>
          <AdminButton icon={<Upload aria-hidden="true" />} aria-disabled={reading || undefined} onClick={() => { if (!reading) choose(files.current); }}>Choose a photo</AdminButton>
        </div>}
        {media.length === 0 && (phone || !canEdit) && <div className="ui-photos-drop" data-empty><ImagePlus aria-hidden="true" /><strong>No photo yet</strong>{canEdit && <p role="status">{reading ? "Getting the photo ready…" : `Up to ${MEDIA_MAX_PER_PRODUCT}. The first becomes the main photo.`}</p>}</div>}
      </div>
      {canEdit && room <= 0 && <p className="ui-photos-about">This product has all {MEDIA_MAX_PER_PRODUCT} photos. Remove one to add another.</p>}
      {canEdit && phone && room > 0 && <div className={barTaken ? "ui-photos-add" : "ui-settings-bar"}><AdminButton kind={media.length === 0 ? "main" : "second"} icon={<Camera aria-hidden="true" />} aria-disabled={reading || undefined} onClick={() => { if (!reading) setChoosing(true); }}>{media.length === 0 ? "Add a photo" : "Add another"}</AdminButton></div>}
      {canEdit && <>{picker(files, "Choose a photo")}{picker(camera, "Take a photo", "environment")}</>}
    </div>
    {choosing && <AdminDialog title="Add a photo" description="Large photos are made smaller for you." onClose={() => setChoosing(false)} onSubmit={() => undefined}>
      <div className="ui-photo-ways">
        <button type="button" onClick={() => choose(camera.current)}><Camera aria-hidden="true" />Take a photo</button>
        <button type="button" onClick={() => choose(files.current)}><Images aria-hidden="true" />Choose from the phone</button>
      </div>
    </AdminDialog>}
    {photo && <PhotoDialog title={phone ? "New photo" : "Add this photo?"} description={phone ? undefined : photo.name} url={photo.url} problem={problem} start={{ altFi: product.nameFi, altEn: product.nameEn }} confirm="Add photo" failed="The photo was not sent." again={phone && <AdminButton onClick={() => { before.current = null; choose(taken ? camera.current : files.current); }}>{taken ? "Take again" : "Choose again"}</AdminButton>} onSend={add} onClose={closeNew} />}
    {dialog?.kind === "text" && <PhotoDialog title="Edit the text" url={dialog.item.url} start={dialog.item} confirm="Save" failed="The text was not saved." onClose={() => setDialog(null)} onSend={async (texts) => {
      await savePhotoTexts(dialog.item.attachmentId, texts);
      setDialog(null);
      showAdminToast("Text saved");
      productsChanged();
    }} />}
    {dialog?.kind === "remove" && <AdminConfirmDialog open title={dialog.item.isPrimary ? "Remove the main photo?" : "Remove this photo?"} description={replaces ? "Choose which photo takes its place." : others.length > 0 ? "This cannot be undone." : "The product then has no photo. It still sells."} confirmLabel="Remove photo" cancelLabel="Keep it" destructive onCancel={() => setDialog(null)} onConfirm={() => remove(dialog.item)}>
      {replaces ? <div className="ui-photo-choices" role="radiogroup" aria-label="New main photo">{others.map(({ attachmentId, url, altEn, altFi }) => <label key={attachmentId}>
        <input type="radio" name="replacement" value={attachmentId} checked={replacement === attachmentId} onChange={() => setReplacement(attachmentId)} />
        <Image src={url} alt="" width={190} height={110} unoptimized /><span>{altEn || altFi}</span>
      </label>)}</div> : <Image className="ui-photo-removed" src={dialog.item.url} alt={dialog.item.altEn || dialog.item.altFi} width={190} height={110} unoptimized />}
    </AdminConfirmDialog>}
  </Card>;
}
