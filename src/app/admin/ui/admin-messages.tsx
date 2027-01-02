"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { CircleAlert, CircleCheck, Copy, Info, TriangleAlert, X } from "lucide-react";
import { readStored, writeStored } from "@/lib/browser-storage";
import { shopToday } from "../shared/shop-location";
import { AdminButton, AdminIconButton } from "./admin-controls";

/** Messages of the admin redesign (#942). Which situation gets which message: docs/design/admin-redesign/rules.md#messages. */

export const TOAST_MS = 10_000;
type Toast = { id: number; text: string; /** A page to open, or a step such as undoing it. */ next?: { label: string; href: string } | { label: string; onClick: () => void } };

let toast: Toast | null = null;
let lastToastId = 0;
const toastListeners = new Set<() => void>();
function setToast(next: Toast | null) {
  toast = next;
  toastListeners.forEach((listener) => listener());
}
function subscribeToToast(listener: () => void) {
  toastListeners.add(listener);
  return () => { toastListeners.delete(listener); };
}

/** Says that something worked. It replaces an earlier toast and stays when the page changes. Never for an error or something that must be read. */
export function showAdminToast(text: string, next?: Toast["next"]) {
  setToast({ id: ++lastToastId, text, next });
}

/** Rendered once, in the admin layout. The empty region is always there, so screen readers announce what appears in it. */
export function AdminToastRegion({ className = "" }: { className?: string }) {
  const current = useSyncExternalStore(subscribeToToast, () => toast, () => null);
  return <div className={`ui-toast-region ${className}`.trim()} role="status">{current && <ToastMessage key={current.id} toast={current} />}</div>;
}

function ToastMessage({ toast: { text, next } }: { toast: Toast }) {
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const remainingMs = useRef(TOAST_MS);
  const focusedBefore = useRef<HTMLElement | null>(null);
  const waiting = pointed || focused;
  useEffect(() => {
    if (waiting) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => setToast(null), remainingMs.current);
    return () => { clearTimeout(timer); remainingMs.current -= Date.now() - startedAt; };
  }, [waiting]);
  return (
    <div
      className="ui-toast"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setPointed(true); }}
      onPointerLeave={() => setPointed(false)}
      onFocus={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) focusedBefore.current = event.relatedTarget as HTMLElement | null; setFocused(true); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    >
      <CircleCheck aria-hidden="true" />
      <span>{text}</span>
      {next && ("href" in next
        ? <Link href={next.href} onClick={() => setToast(null)}>{next.label}</Link>
        : <button type="button" className="ui-toast-step" onClick={() => { focusedBefore.current?.focus(); setToast(null); next.onClick(); }}>{next.label}</button>)}
      <AdminIconButton label="Close message" kind="quiet" size="small" icon={<X aria-hidden="true" />} onClick={() => { focusedBefore.current?.focus(); setToast(null); }} />
    </div>
  );
}

/** Copies a text. A copy that failed is no success, so no toast: show `note` next to the button. It leaves when a copy works. */
export function useAdminCopy() {
  const [notCopied, setNotCopied] = useState<string | null>(null);
  async function copy(text: string, failure: string, onCopied: () => void) {
    try { await navigator.clipboard.writeText(text); } catch { return setNotCopied(failure); }
    setNotCopied(null);
    onCopied();
  }
  return { copy: (...args: Parameters<typeof copy>) => void copy(...args), note: notCopied && <AdminNote kind="blocking-warning" text={notCopied} /> };
}

/** Copies the ID that support needs to find a failure. */
export function AdminCopySupportId({ id, ...button }: { id: string; kind?: "second" | "quiet"; size?: "small" | "medium" }) {
  const [copied, setCopied] = useState(false);
  return <AdminButton {...button} icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(id).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy support ID"}</AdminButton>;
}

/** The support ID of a failed request, out of the way until somebody asks for it. */
export function AdminSupportDetails({ id }: { id: string }) {
  return <details className="ui-support"><summary>Details</summary><div><span>Support ID <code>{id}</code></span><AdminCopySupportId key={id} id={id} kind="quiet" size="small" /></div></details>;
}

const CLOSED_NOTES_KEY = "metsanilo-admin-closed-notes";
type ClosedNotes = Record<string, { text: string; day?: string }>;
const noteListeners = new Set<() => void>();
function subscribeToNotes(listener: () => void) {
  noteListeners.add(listener);
  return () => { noteListeners.delete(listener); };
}

/** Only a hash of the text is kept in the browser, because a note can name a customer. */
function hashText(text: string) {
  let hash = 0;
  for (const character of text) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) | 0;
  return hash.toString(36);
}

function readClosedNotes(): ClosedNotes {
  try { return JSON.parse(readStored(CLOSED_NOTES_KEY) ?? "{}") as ClosedNotes ?? {}; } catch { return {}; }
}

function isNoteClosed(id: string, text: string) {
  const closed = readClosedNotes()[id];
  return closed?.text === hashText(text) && (closed.day === undefined || closed.day === shopToday());
}

function closeNote(id: string, text: string, untilTomorrow: boolean) {
  // Warnings closed on an earlier day are open again, so their entries can go.
  const kept = Object.entries(readClosedNotes()).filter(([, note]) => note && (note.day === undefined || note.day === shopToday()));
  const closed: ClosedNotes = { ...Object.fromEntries(kept), [id]: { text: hashText(text), ...(untilTomorrow && { day: shopToday() }) } };
  try { writeStored(CLOSED_NOTES_KEY, JSON.stringify(closed)); } catch { /* Without storage the note stays open. */ }
  noteListeners.forEach((listener) => listener());
}

type NoteContent = { /** The point in a few words, in bold. */ title?: string; text: string; /** The button or link that solves it. */ action?: ReactNode; /** The ID of the failed request, when its answer had one. */ supportId?: string };
type NoteProps = NoteContent & (
  /** `id` names the note in this browser's memory of closed notes; include the record's ID when the note is about one record. */
  | { kind: "information" | "warning"; id: string }
  | { kind: "blocking-warning" | "blocking-error" }
  | { kind: "partial-failure"; onClose: () => void }
);

/**
 * A message next to what it is about. The kind decides the colour and how it leaves:
 * information stays closed until its text changes, a warning comes back the next day, and a blocking message cannot be closed.
 */
export function AdminNote(props: NoteProps) {
  if (props.kind === "information" || props.kind === "warning") return <RememberedNote {...props} kind={props.kind} />;
  return <NoteBox {...props} onClose={props.kind === "partial-failure" ? props.onClose : undefined} />;
}

function RememberedNote({ id, ...note }: NoteContent & { kind: "information" | "warning"; id: string }) {
  const content = `${note.title ?? ""} ${note.text}`;
  const closed = useSyncExternalStore(subscribeToNotes, () => isNoteClosed(id, content), () => true);
  return closed ? null : <NoteBox {...note} onClose={() => closeNote(id, content, note.kind === "warning")} />;
}

function NoteBox({ kind, title, text, action, supportId, onClose }: NoteContent & { kind: NoteProps["kind"]; onClose?: () => void }) {
  const isError = kind === "blocking-error" || kind === "partial-failure";
  const tone = isError ? "blocked" : kind === "information" ? "new" : "needs";
  const Icon = isError ? CircleAlert : kind === "information" ? Info : TriangleAlert;
  const message = <p>{title && <><strong>{title}</strong>{" "}</>}{text}</p>;
  return (
    <div className={`ui-note ui-note-${tone}`} role={isError ? "alert" : "status"}>
      <Icon aria-hidden="true" />
      {supportId ? <div className="ui-note-message">{message}<AdminSupportDetails id={supportId} /></div> : message}
      {action}
      {onClose && <AdminIconButton label="Close message" kind="quiet" size="small" icon={<X aria-hidden="true" />} onClick={onClose} />}
    </div>
  );
}
