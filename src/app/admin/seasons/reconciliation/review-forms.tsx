"use client";

import { memo, useId, useState, type FormEvent, type ReactNode } from "react";
import { AdminFieldError, AdminNotice, useAdminDialogFocus } from "../../presentation";
import { toFormFailure, type FormFailure } from "../season-model";

/** The form parts of the review page, which keeps the earlier look until #963. */
function SeasonDialog({ title, description, onClose, children }: { title: string; description?: string; onClose: () => void; children: ReactNode }) {
  const ref = useAdminDialogFocus<HTMLElement>(true, onClose);
  const titleId = useId();
  return <div className="admin-dialog-backdrop"><section ref={ref} className="admin-dialog card" role="dialog" aria-modal="true" aria-labelledby={titleId}>
    <h2 id={titleId}>{title}</h2>
    {description && <p>{description}</p>}
    {children}
  </section></div>;
}

/** An error with one way forward. Memoized because `AdminNotice` takes focus whenever its children change, which would interrupt typing. */
export const ErrorActionNotice = memo(function ErrorActionNotice({ message, actionLabel, onAction }: { message: string; actionLabel?: string; onAction?: () => void }) {
  return <AdminNotice tone="error" live><p>{message}</p>{actionLabel && onAction && <button type="button" className="btn btn-secondary mt-2" onClick={onAction}>{actionLabel}</button>}</AdminNotice>;
});

/** After someone else's change, a form offers the latest version instead of overwriting it. */
function FormFailureNotice({ failure, onLoadLatest }: { failure: FormFailure | null; onLoadLatest?: () => void }) {
  return failure && <ErrorActionNotice message={failure.message} actionLabel={failure.stale ? "Load latest version" : undefined} onAction={onLoadLatest} />;
}

/** `busy` stays on after success, because the dialog then closes or the page changes and must not save twice. */
export function useSave(save: () => Promise<void>) {
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try { await save(); } catch (error) { setFailure(toFormFailure(error)); setBusy(false); }
  }
  return { failure, busy, submit };
}

type FormDialogProps = { title: string; description?: string; onClose: () => void; onLoadLatest?: () => void };

export function FormDialog({ title, description, onClose, onLoadLatest, submitLabel, form, children }: FormDialogProps & { submitLabel: string; form: ReturnType<typeof useSave>; children: ReactNode }) {
  return <SeasonDialog title={title} description={description} onClose={() => { if (!form.busy) onClose(); }}>
    <form className="mt-4 grid gap-4" onSubmit={form.submit}>
      <FormFailureNotice failure={form.failure} onLoadLatest={onLoadLatest} />
      {children}
      <div className="admin-dialog-actions"><button type="button" className="btn btn-secondary" onClick={onClose} disabled={form.busy}>Cancel</button><button type="submit" className="btn" disabled={form.busy}>{form.busy ? "Saving…" : submitLabel}</button></div>
    </form>
  </SeasonDialog>;
}

export function Field({ label, name, error, hint, children }: { label: string; name: string; error?: string; hint?: string; children: (props: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode }) {
  const id = `${useId()}-${name}`;
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return <div className={`field${error ? " field-invalid" : ""}`}>
    <label htmlFor={id} className="font-bold">{label}</label>
    {children({ id, "aria-invalid": Boolean(error), "aria-describedby": described || undefined })}
    {hint && <small id={`${id}-hint`}>{hint}</small>}
    <AdminFieldError id={`${id}-error`} message={error} />
  </div>;
}
