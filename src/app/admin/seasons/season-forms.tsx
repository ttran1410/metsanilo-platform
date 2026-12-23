"use client";

import { memo, useId, useState, type FormEvent, type ReactNode } from "react";
import { AdminFieldError, AdminNotice, useAdminDialogFocus } from "../presentation";
import { AdminRequestError } from "../shared/admin-response";
import { SEASON_STATUS_LABELS, type SeasonStatus } from "./season-model";

export type FormFailure = { message: string; stale: boolean; fields: Record<string, string> };

export function toFormFailure(error: unknown): FormFailure {
  if (!(error instanceof AdminRequestError)) return { message: "The server did not answer. Check your connection and whether the change was saved, then try again.", stale: false, fields: {} };
  const stale = error.code === "STALE_VERSION";
  const message = stale ? "Someone else changed this since you opened it. Load the latest version before you save." : error.message;
  return { message: error.correlationId && error.status >= 500 ? `${message} (Reference: ${error.correlationId})` : message, stale, fields: error.fieldErrors ?? {} };
}

export function SeasonDialog({ title, description, onClose, children }: { title: string; description?: string; onClose: () => void; children: ReactNode }) {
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

function StatusField({ value, onChange, hint }: { value: SeasonStatus; onChange: (status: SeasonStatus) => void; hint?: string }) {
  return <Field label="Status" name="status" hint={hint}>{(props) => <select {...props} value={value} onChange={(event) => onChange(event.target.value as SeasonStatus)}>
    {(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] as const).map((status) => <option key={status} value={status}>{SEASON_STATUS_LABELS[status]}</option>)}
  </select>}</Field>;
}

export type SeasonFormValues = { nameFi: string; nameEn: string; startDate: string; endDate: string; notes: string };

/** Names, dates and notes of a shared season; used to create, duplicate and edit one. */
export function SeasonFormDialog({ initial, submitLabel, onSave, ...dialog }: FormDialogProps & { initial: SeasonFormValues; submitLabel: string; onSave: (values: Omit<SeasonFormValues, "notes"> & { notes: string | null }) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  const form = useSave(() => onSave({ ...values, notes: values.notes.trim() || null }));
  const errors = form.failure?.fields;
  const set = (key: keyof SeasonFormValues) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }));
  return <FormDialog {...dialog} submitLabel={submitLabel} form={form}>
    <Field label="Finnish name" name="nameFi" error={errors?.nameFi}>{(props) => <input {...props} required minLength={2} maxLength={120} value={values.nameFi} onChange={set("nameFi")} />}</Field>
    <Field label="English name" name="nameEn" error={errors?.nameEn}>{(props) => <input {...props} required minLength={2} maxLength={120} value={values.nameEn} onChange={set("nameEn")} />}</Field>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="First day" name="startDate" error={errors?.startDate}>{(props) => <input {...props} type="date" required value={values.startDate} onChange={set("startDate")} />}</Field>
      <Field label="Last day" name="endDate" error={errors?.endDate}>{(props) => <input {...props} type="date" required value={values.endDate} onChange={set("endDate")} />}</Field>
    </div>
    <Field label="Staff notes" name="notes" error={errors?.notes}>{(props) => <textarea {...props} rows={2} maxLength={2000} value={values.notes} onChange={set("notes")} />}</Field>
  </FormDialog>;
}

export type AssignmentValues = { startDate: string; endDate: string; status: SeasonStatus; targetLitres: string; notes: string };

export function toAssignmentPayload(values: AssignmentValues) {
  return {
    startDate: values.startDate,
    endDate: values.endDate,
    status: values.status,
    targetVolumeMl: values.targetLitres.trim() ? Math.round(Number(values.targetLitres) * 1000) : null,
    notes: values.notes.trim() || null,
  };
}

/** One product's harvest dates, status, target and notes in a season. */
export function AssignmentFields({ values, onChange, errors = {}, seasonRange }: { values: AssignmentValues; onChange: (values: AssignmentValues) => void; errors?: Record<string, string>; seasonRange?: string }) {
  const set = (key: keyof AssignmentValues) => (event: { target: { value: string } }) => onChange({ ...values, [key]: event.target.value });
  return <div className="grid gap-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="First harvest day" name="startDate" error={errors.startDate}>{(props) => <input {...props} type="date" required value={values.startDate} onChange={set("startDate")} />}</Field>
      <Field label="Last harvest day" name="endDate" error={errors.endDate}>{(props) => <input {...props} type="date" required value={values.endDate} onChange={set("endDate")} />}</Field>
    </div>
    {seasonRange && <p className="muted text-sm">The season runs {seasonRange}. To use other dates, extend the season first.</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <StatusField value={values.status} onChange={(status) => onChange({ ...values, status })} />
      <Field label="Target (litres)" name="targetVolumeMl" error={errors.targetVolumeMl} hint="Optional. Does not limit capacity.">{(props) => <input {...props} type="number" min="0.001" step="any" value={values.targetLitres} onChange={set("targetLitres")} />}</Field>
    </div>
    <Field label="Staff notes" name="notes" error={errors.notes}>{(props) => <textarea {...props} rows={2} maxLength={2000} value={values.notes} onChange={set("notes")} />}</Field>
  </div>;
}

export function AssignmentFormDialog({ initial, seasonRange, onSave, ...dialog }: FormDialogProps & { initial: AssignmentValues; seasonRange?: string; onSave: (payload: ReturnType<typeof toAssignmentPayload>) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  const form = useSave(() => onSave(toAssignmentPayload(values)));
  return <FormDialog {...dialog} submitLabel="Save harvest" form={form}><AssignmentFields values={values} onChange={setValues} errors={form.failure?.fields} seasonRange={seasonRange} /></FormDialog>;
}
