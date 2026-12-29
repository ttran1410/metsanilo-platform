"use client";

import { useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { RefreshCw } from "lucide-react";
import { MEDIA_ALT_MAX_LENGTH } from "@/lib/media-limits";
import { AdminDialog } from "../presentation";
import { AdminRequestError } from "../shared/admin-response";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import type { PhotoProblem } from "./photo-file";
import { photoFailure, type PhotoTexts } from "./photo-requests";
import "./photos.css";

type Errors = Partial<Record<keyof PhotoTexts, string>>;
const wrongTexts = (texts: PhotoTexts): Errors => ({
  ...(!texts.altFi.trim() && { altFi: "Write in Finnish what the photo shows." }),
  ...(!texts.altEn.trim() && { altEn: "Write in English what the photo shows." }),
});

/** A photo and what it shows, before it is sent or later. After a failure the texts and the photo stay. A whole page on a phone. */
export function PhotoDialog({ title, description, url, start, confirm, failed, problem, whole = false, again, onSend, onClose }: {
  title: string; description?: string; url: string; start: PhotoTexts; confirm: string;
  /** What did not happen, such as "The photo was not sent." */
  failed: string;
  /** Another file was chosen and cannot be used. */
  problem?: PhotoProblem | null;
  /** Shows the whole picture instead of filling the frame, for a logo. */
  whole?: boolean;
  /** Chooses another file. */
  again?: ReactNode;
  onSend: (texts: PhotoTexts) => Promise<void>; onClose: () => void;
}) {
  const [texts, setTexts] = useState(start);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  function set(values: Partial<PhotoTexts>) {
    const next = { ...texts, ...values };
    setTexts(next);
    if (Object.keys(errors).length > 0) setErrors(wrongTexts(next));
  }
  function refuse(wrong: Errors) {
    setErrors(wrong);
    setTimeout(() => fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  async function submit() {
    setFailure("");
    const wrong = wrongTexts(texts);
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    setErrors({});
    setBusy(true);
    try {
      await onSend({ altFi: texts.altFi.trim(), altEn: texts.altEn.trim() });
    } catch (error) {
      if (error instanceof AdminRequestError && error.fieldErrors) refuse(error.fieldErrors);
      else setFailure(`${photoFailure(error)} Your texts are kept.`);
      setBusy(false);
    }
  }
  const text = (name: keyof PhotoTexts, label: string, hint?: string) => <AdminField label={label} hint={hint} error={errors[name]}>{(control) => <input {...control} name={name} autoComplete="off" lang={name === "altFi" ? "fi" : "en"} maxLength={MEDIA_ALT_MAX_LENGTH} value={texts[name]} onChange={(event) => set({ [name]: event.target.value })} />}</AdminField>;
  return <AdminDialog title={title} description={description} busy={busy} onClose={onClose} onSubmit={() => void submit()} actions={<>{again}<AdminButton type="submit" kind="main" saving={busy} icon={failure && <RefreshCw aria-hidden="true" />}>{failure ? "Try again" : confirm}</AdminButton></>}>
    {failure && <AdminNote kind="blocking-error" title={failed} text={failure} />}
    {!failure && problem && <AdminNote kind="blocking-error" title={problem.title} text={problem.text} />}
    <div className="ui-photo-form" ref={fields}>
      <Image src={url} alt="" width={150} height={150} unoptimized data-whole={whole || undefined} />
      <div>{text("altFi", "What it shows, in Finnish")}{text("altEn", "What it shows, in English", "Read aloud to people who cannot see the photo.")}</div>
    </div>
  </AdminDialog>;
}
