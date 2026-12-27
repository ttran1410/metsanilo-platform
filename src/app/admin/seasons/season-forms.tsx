"use client";

import { memo, useId, useState, type FormEvent, type ReactNode } from "react";
import { AdminFieldError, AdminNotice, useAdminDialogFocus } from "../presentation";
import { AdminRequestError } from "../shared/admin-response";
import { formatRange, leftOutHarvests, productName, SEASON_STATUS_LABELS, suggestHarvestDates, type SeasonAssignment, type SeasonStatus } from "./season-model";

export type FormFailure = { message: string; stale: boolean; fields: Record<string, string> };

export function toFormFailure(error: unknown): FormFailure {
  if (!(error instanceof AdminRequestError)) return { message: "The server did not answer. Check your connection and whether the change was saved, then try again.", stale: false, fields: {} };
  // A record that is gone was removed, or removed and added again, since the page loaded (#761).
  const stale = error.code === "STALE_VERSION" || error.code === "NOT_FOUND";
  const named = (error.detail as { productNames?: string } | null | undefined)?.productNames;
  const message = stale ? `${named ? `${named}: ` : ""}Someone else changed this since you opened it. Load the latest version before you save.` : error.message;
  return { message: error.correlationId && error.status >= 500 ? `${message} (Reference: ${error.correlationId})` : message, stale, fields: error.fieldErrors ?? {} };
}

/** `list`: wider, and the `admin-dialog-scroll` part scrolls while the title and buttons stay in view. */
export function SeasonDialog({ title, description, list = false, onClose, children }: { title: string; list?: boolean; description?: string; onClose: () => void; children: ReactNode }) {
  const ref = useAdminDialogFocus<HTMLElement>(true, onClose);
  const titleId = useId();
  return <div className="admin-dialog-backdrop"><section ref={ref} className={`admin-dialog card${list ? " admin-dialog-list" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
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

function StatusField({ value, onChange, isNew }: { value: SeasonStatus; onChange: (status: SeasonStatus) => void; isNew: boolean }) {
  return <Field label="Status" name="status">{(props) => <select {...props} value={value} onChange={(event) => onChange(event.target.value as SeasonStatus)}>
    {(isNew ? ["UPCOMING", "ACTIVE"] as const : ["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] as const).map((status) => <option key={status} value={status}>{SEASON_STATUS_LABELS[status]}</option>)}
  </select>}</Field>;
}

export type SeasonFormValues = { nameFi: string; nameEn: string; startDate: string; endDate: string; notes: string };

type HarvestDates = { startDate: string; endDate: string };
export type SeasonHarvestMove = HarvestDates & { assignmentId: string; expectedVersion: number };

/**
 * Names, dates and notes of a shared season; used to create, duplicate and edit one. When editing, `harvests` that the
 * new dates leave out get their own dates here, because neither can be saved without the other (#710).
 */
export function SeasonFormDialog({ initial, submitLabel, harvests = [], harvestNote, onSave, ...dialog }: FormDialogProps & { initial: SeasonFormValues; submitLabel: string; harvests?: SeasonAssignment[]; harvestNote?: string; onSave: (values: Omit<SeasonFormValues, "notes"> & { notes: string | null }, moves: SeasonHarvestMove[]) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  // Only dates staff typed; the others keep following the season dates.
  const [typed, setTyped] = useState<Record<string, Partial<HarvestDates>>>({});
  const moves = leftOutHarvests(values, harvests).map((harvest) => ({ harvest, dates: { ...suggestHarvestDates(initial, values, harvest), ...typed[harvest.id] } }));
  const form = useSave(() => onSave({ ...values, notes: values.notes.trim() || null }, moves.map(({ harvest, dates }) => ({ assignmentId: harvest.id, expectedVersion: harvest.version, ...dates }))));
  const errors = form.failure?.fields;
  const setHarvest = (id: string, key: keyof HarvestDates) => (event: { target: { value: string } }) => setTyped((current) => ({ ...current, [id]: { ...current[id], [key]: event.target.value } }));
  const set = (key: keyof SeasonFormValues) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }));
  return <FormDialog {...dialog} submitLabel={submitLabel} form={form}>
    <Field label="Finnish name" name="nameFi" error={errors?.nameFi}>{(props) => <input {...props} required minLength={2} maxLength={120} value={values.nameFi} onChange={set("nameFi")} />}</Field>
    <Field label="English name" name="nameEn" error={errors?.nameEn}>{(props) => <input {...props} required minLength={2} maxLength={120} value={values.nameEn} onChange={set("nameEn")} />}</Field>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="First day" name="startDate" error={errors?.startDate}>{(props) => <input {...props} type="date" required max="9999-12-31" value={values.startDate} onChange={set("startDate")} />}</Field>
      <Field label="Last day" name="endDate" error={errors?.endDate}>{(props) => <input {...props} type="date" required max="9999-12-31" value={values.endDate} onChange={set("endDate")} />}</Field>
    </div>
    {moves.length > 0 && <section className="grid gap-3" aria-label="Harvests to move">
      <p>These harvests do not fit the new season dates. Check their new dates; they are saved together with the season.{harvestNote && ` ${harvestNote}`}</p>
      {moves.map(({ harvest, dates }) => <fieldset key={harvest.id} className="admin-record-card grid gap-3">
        <legend className="sr-only">{productName(harvest)}</legend>
        <div><strong>{productName(harvest)}</strong><p className="muted text-sm">Now {formatRange(harvest)}</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First harvest day" name={`${harvest.id}-start`} error={errors?.[`harvests.${harvest.id}.startDate`]}>{(props) => <input {...props} type="date" required max="9999-12-31" value={dates.startDate} onChange={setHarvest(harvest.id, "startDate")} />}</Field>
          <Field label="Last harvest day" name={`${harvest.id}-end`} error={errors?.[`harvests.${harvest.id}.endDate`]}>{(props) => <input {...props} type="date" required max="9999-12-31" value={dates.endDate} onChange={setHarvest(harvest.id, "endDate")} />}</Field>
        </div>
      </fieldset>)}
    </section>}
    <Field label="Staff notes" name="notes" error={errors?.notes}>{(props) => <textarea {...props} rows={2} maxLength={2000} value={values.notes} onChange={set("notes")} />}</Field>
  </FormDialog>;
}

const PAUSE_REASON_LENGTH = { minLength: 2, maxLength: 500 };

function PauseReasonField({ value, onChange, error }: { value: string; onChange: (reason: string) => void; error?: string }) {
  return <Field label="Reason for the pause" name="reason" error={error} hint="Staff see it while sales are paused, and it stays in the audit log. Do not write customer details.">{(props) => <textarea {...props} required rows={2} {...PAUSE_REASON_LENGTH} value={value} onChange={(event) => onChange(event.target.value)} />}</Field>;
}

/** Pausing a season or one harvest: what stops, and why (#779). `children` lists what is affected. */
export function PauseDialog({ submitLabel, onSave, children, ...dialog }: FormDialogProps & { submitLabel: string; onSave: (reason: string) => Promise<void>; children?: ReactNode }) {
  const [reason, setReason] = useState("");
  const form = useSave(() => onSave(reason.trim()));
  return <FormDialog {...dialog} submitLabel={submitLabel} form={form}>
    {children}
    <PauseReasonField value={reason} onChange={setReason} error={form.failure?.fields.reason} />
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

type AssignmentFieldsProps = { values: AssignmentValues; onChange: (values: AssignmentValues) => void; errors?: Record<string, string>; /** A new harvest starts as upcoming or active (#826). */ isNew?: boolean };

/** One product's harvest dates, status, target and notes in a season. */
export function AssignmentFields({ seasonRange, ...options }: AssignmentFieldsProps & { seasonRange?: string }) {
  const { values, onChange, errors = {} } = options;
  const set = (key: keyof AssignmentValues) => (event: { target: { value: string } }) => onChange({ ...values, [key]: event.target.value });
  return <div className="grid gap-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="First harvest day" name="startDate" error={errors.startDate}>{(props) => <input {...props} type="date" required value={values.startDate} onChange={set("startDate")} />}</Field>
      <Field label="Last harvest day" name="endDate" error={errors.endDate}>{(props) => <input {...props} type="date" required value={values.endDate} onChange={set("endDate")} />}</Field>
    </div>
    {seasonRange && <p className="muted text-sm">The season runs {seasonRange}. To use other dates, extend the season first.</p>}
    <HarvestOptionFields {...options} />
  </div>;
}

export function HarvestOptionFields({ values, onChange, errors = {}, isNew = false }: AssignmentFieldsProps) {
  const set = (key: keyof AssignmentValues) => (event: { target: { value: string } }) => onChange({ ...values, [key]: event.target.value });
  return <>
    <div className="grid gap-4 sm:grid-cols-2">
      <StatusField isNew={isNew} value={values.status} onChange={(status) => onChange({ ...values, status })} />
      <Field label="Target (litres)" name="targetVolumeMl" error={errors.targetVolumeMl} hint="Optional. Does not limit capacity.">{(props) => <input {...props} type="number" min="0.001" step="any" value={values.targetLitres} onChange={set("targetLitres")} />}</Field>
    </div>
    <Field label="Staff notes" name="notes" error={errors.notes}>{(props) => <textarea {...props} rows={2} maxLength={2000} value={values.notes} onChange={set("notes")} />}</Field>
  </>;
}

export function AssignmentFormDialog({ initial, seasonRange, onSave, ...dialog }: FormDialogProps & { initial: AssignmentValues; seasonRange?: string; onSave: (payload: ReturnType<typeof toAssignmentPayload> & { reason?: string }) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  const [reason, setReason] = useState("");
  const pausing = values.status === "PAUSED" && initial.status !== "PAUSED";
  const form = useSave(() => onSave({ ...toAssignmentPayload(values), ...(pausing && { reason: reason.trim() }) }));
  return <FormDialog {...dialog} submitLabel="Save harvest" form={form}>
    <AssignmentFields values={values} onChange={setValues} errors={form.failure?.fields} seasonRange={seasonRange} />
    {pausing && <PauseReasonField value={reason} onChange={setReason} error={form.failure?.fields.reason} />}
  </FormDialog>;
}
