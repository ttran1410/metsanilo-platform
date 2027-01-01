"use client";

import { useId, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import type { listSeasonProductOptions } from "@/domain/shared-seasons";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { formatStorefrontDate } from "@/lib/format";
import { litresText, parseLitres, shortRange } from "../availability/day-model";
import { adminRequest, AdminRequestError } from "../shared/admin-response";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListData } from "../shared/use-admin-list";
import { AdminCalendar } from "../ui/admin-calendar";
import { AdminButton, AdminButtonLink, AdminField, AdminProductName, AdminSelect } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { noFreeDay, overlaps, wholeSeason, type CalendarLimits } from "../ui/calendar-limits";
import { AdminConfirmDialog, AdminDialog } from "../ui/primitives";
import { LitresDaysOptions, litresPayload, litresPlan, litresSummary, NO_LITRES, SoldTwiceNote, tooManyLitres, wrongLitres, type LitresValues } from "./harvest-litres";
import {
  asStaleSeasonForm, availabilityHref, formatRange, gapReasons, gapsAfterSeasonStart, harvestLimits, leftOutHarvests, loadedOf, nameProducts, NO_DAYS, onLatestVersion, productName, removalBlockers, SALE_DATES_WARNING, SEASON_STATUS_LABELS, seasonDates, seasonLimits, sendSeasonCommand, suggestHarvestDates, toFormFailure, withFittingDays,
  type DateRange, type FormFailure, type HeldDays, type Loaded, type SeasonAssignment, type SeasonDetail, type SeasonStatus, type SharedSeason,
} from "./season-model";
import { PeopleWaitingNote } from "./season-parts";

/** Every form about a season or a harvest. A refused save keeps what was typed. */

type Errors = Record<string, string | undefined>;
type DialogProps = { title: string; description?: string; /** After someone else's change: gives the form the latest version, or closes it when it no longer applies. */ onLoadLatest?: () => void | Promise<void>; onClose: () => void };

/** The first wrong field of the form on top, once the messages are on the page. A closed calendar has its button instead. */
export const showFirst = () => setTimeout(() => [...document.querySelectorAll(":is(.ui-season-form, .ui-season-add)")].at(-1)?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]')?.focus());

/** `busy` stays on after success, because the dialog then closes or the page changes and must not save twice. */
export function useDialogForm(wrong: () => Errors, save: () => Promise<void>, readFailure: (error: unknown) => FormFailure = toFormFailure) {
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (busy) return;
    setFailure(null);
    setTried(true);
    if (Object.values(wrong()).some(Boolean)) return showFirst();
    setBusy(true);
    try { await save(); } catch (error) {
      const refused = readFailure(error);
      setFailure(refused);
      setBusy(false);
      if (Object.keys(refused.fields).length > 0) showFirst();
    }
  }
  async function loadLatest(load: () => void | Promise<void>) {
    try { await load(); } catch {
      return setFailure((current) => current && { ...current, message: "The latest version did not load. Check your connection, then try again." });
    }
    setFailure(null);
    // The button that was pressed goes away.
    setTimeout(() => { const form = [...document.querySelectorAll(".ui-season-form")].at(-1); (form?.querySelector<HTMLElement>("[data-first-focus]") ?? form?.querySelector<HTMLElement>("input, select, textarea"))?.focus(); });
  }
  /** What the server refused was about the old value. */
  const typed = (...names: string[]) => setFailure((current) => current && names.some((name) => name in current.fields) ? { ...current, fields: Object.fromEntries(Object.entries(current.fields).filter(([name]) => !names.includes(name))) } : current);
  return { errors: { ...failure?.fields, ...(tried && wrong()) } as Errors, failure, busy, submit, loadLatest, typed };
}

export function FormDialog({ title, description, onClose, onLoadLatest, form, submitLabel, cancelLabel, destructive = false, blocked = false, children }: DialogProps & { form: ReturnType<typeof useDialogForm>; submitLabel: string; cancelLabel?: string; destructive?: boolean; blocked?: boolean; children?: ReactNode }) {
  const { failure, busy } = form;
  return <AdminDialog title={title} description={description} busy={busy} cancelLabel={cancelLabel} onClose={onClose} onSubmit={() => { if (!blocked) void form.submit(); }} actions={<AdminButton type="submit" kind={destructive ? "danger" : "main"} saving={busy} disabled={blocked}>{submitLabel}</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title ?? "Not saved."} text={failure.message} action={failure.stale && onLoadLatest && <AdminButton size="small" onClick={() => void form.loadLatest(onLoadLatest)}>Load the latest version</AdminButton>} />}
    <div className="ui-season-form">{children}</div>
  </AdminDialog>;
}

type DayNames = readonly [first: string, last: string];
const DAY_NAMES: DayNames = ["startDate", "endDate"];

/** Without a free day the calendar has nothing to choose, so the message is why. */
export function wrongDays({ startDate, endDate }: DateRange, names = DAY_NAMES, limits: CalendarLimits = {}): Errors {
  if (!isSupportedCalendarDate(startDate)) return { [names[0]]: noFreeDay(limits) ?? "Choose the first and the last day." };
  return isSupportedCalendarDate(endDate) ? {} : { [names[1]]: "Choose the last day." };
}

/** A first and a last day in one calendar. */
export function DaysField({ label, names = DAY_NAMES, values, errors, onChange, ...calendar }: { label: string; names?: DayNames; values: DateRange; limits: CalendarLimits; opensOn?: string; firstFocus?: boolean; errors: Errors; onChange: (days: DateRange) => void; onSeasonDays?: () => void }) {
  const id = useId();
  const error = errors[names[0]] ?? errors[names[1]];
  return <div className="ui-field">
    <div className="ui-field-label" aria-hidden="true">{label}</div>
    <AdminCalendar {...calendar} label={label} value={values} errorId={error ? id : undefined} onChange={onChange} />
    {error && <p className="ui-field-error" id={id} role="alert"><CircleAlert aria-hidden="true" />{error}</p>}
  </div>;
}

/** The days in a list of berries: a button that opens their calendar below. */
function DaysButton({ name, values, open, controls, invalid, describedBy, disabled, onToggle }: { name: string; values: DateRange; open: boolean; controls: string; invalid: boolean; describedBy?: string; disabled?: boolean; onToggle: () => void }) {
  const days = values.endDate ? shortRange(values.startDate, values.endDate) : values.startDate ? `From ${shortRange(values.startDate, values.startDate)}` : "Choose days";
  return <button type="button" className="ui-control" disabled={disabled} aria-expanded={open} aria-controls={open ? controls : undefined} aria-label={`${name}, ${values.endDate ? `days ${days}` : days.toLowerCase()}`} aria-describedby={describedBy} data-invalid={invalid || undefined} onClick={onToggle}>{days}</button>;
}

/** Staff seldom write one, so it opens from a link. */
export function NotesField({ value, error, onChange }: { value: string; error?: string; onChange: (notes: string) => void }) {
  const [open, setOpen] = useState(value !== "");
  // A note that came with the latest version shows too.
  if (value && !open) setOpen(true);
  if (!open) return <div><AdminButton kind="quiet" size="small" className="ui-season-link" onClick={() => setOpen(true)}>Add a note for staff</AdminButton></div>;
  return <NoteField value={value} error={error} autoFocus={!value} onChange={onChange} />;
}

const NoteField = ({ value, error, autoFocus, onChange }: { value: string; error?: string; autoFocus?: boolean; onChange: (notes: string) => void }) =>
  <AdminField label="Note for staff" optional error={error}>{(control) => <textarea {...control} rows={2} maxLength={2000} autoFocus={autoFocus} value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;

export const Check = ({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) =>
  <label className="ui-season-check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;

/* Seasons */

export type SeasonFormValues = { nameFi: string; nameEn: string; startDate: string; endDate: string; notes: string };
type SeasonHarvestMove = DateRange & Loaded & { assignmentId: string };
type SeasonSaved = Omit<SeasonFormValues, "notes"> & { notes: string | null };

const NO_HARVESTS: SeasonAssignment[] = [];

/** What is wrong with a season's names and days. */
export const wrongSeason = (values: SeasonFormValues): Errors => ({
  ...(values.nameFi.trim().length < 2 && { nameFi: "Write the name in Finnish." }), ...(values.nameEn.trim().length < 2 && { nameEn: "Write the name in English." }),
  ...wrongDays(values),
});

/** A season's names, days and note, in every form that makes or edits one. `children` go between the days and the note. */
export function SeasonFields({ values, errors, limits, opensOn, firstFocus, onChange, children }: { values: SeasonFormValues; errors: Errors; limits: CalendarLimits; opensOn?: string; firstFocus?: boolean; onChange: (change: Partial<SeasonFormValues>) => void; children?: ReactNode }) {
  return <>
    <div className="ui-season-pair">
      <AdminField label="Name in Finnish" error={errors.nameFi}>{(control) => <input {...control} name="nameFi" autoComplete="off" lang="fi" placeholder="Kesä 2027" maxLength={120} value={values.nameFi} onChange={(event) => onChange({ nameFi: event.target.value })} />}</AdminField>
      <AdminField label="Name in English" error={errors.nameEn}>{(control) => <input {...control} name="nameEn" autoComplete="off" lang="en" placeholder="Summer 2027" maxLength={120} value={values.nameEn} onChange={(event) => onChange({ nameEn: event.target.value })} />}</AdminField>
    </div>
    <DaysField label="First and last day of the season" values={values} limits={limits} opensOn={opensOn} firstFocus={firstFocus} errors={errors} onChange={onChange} />
    {children}
    <NotesField value={values.notes} error={errors.notes} onChange={(notes) => onChange({ notes })} />
  </>;
}

/**
 * Names, dates and notes of a season; used to create, duplicate and edit one. When editing, `harvests` that the new
 * dates leave out get their own dates here, because neither can be saved without the other (#710). Other `harvests` come
 * with the latest version of the season.
 */
export function SeasonFormDialog({ initial, opensOn, startsOnDays, submitLabel, harvests = NO_HARVESTS, harvestNote, onSave, children, ...dialog }: DialogProps & { initial: SeasonFormValues; /** The day its calendar shows before one is chosen. */ opensOn?: string; startsOnDays?: boolean; submitLabel: string; children?: ReactNode; harvests?: SeasonAssignment[]; harvestNote?: string; onSave: (values: SeasonSaved, moves: SeasonHarvestMove[]) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  // Only days staff chose; the others keep following the season.
  const [moved, setMoved] = useState<Record<string, DateRange>>({});
  const [openMove, setOpenMove] = useState("");
  const [base, setBase] = useState({ initial, harvests });
  if (harvests !== base.harvests) {
    const daysOf = (list: SeasonAssignment[], id: string) => { const harvest = list.find((one) => one.id === id); return harvest && formatRange(harvest); };
    setBase({ initial, harvests });
    setValues(onLatestVersion(values, base.initial, initial));
    setMoved(Object.fromEntries(Object.entries(moved).filter(([id]) => daysOf(harvests, id) === daysOf(base.harvests, id))));
  }
  const movesId = useId();
  const names = (id: string) => [`harvests.${id}.startDate`, `harvests.${id}.endDate`] as const;
  const moves = leftOutHarvests(values, harvests).map((harvest) => {
    const limits = harvestLimits({ season: values, berry: productName(harvest), others: harvest.otherHarvests ?? [], orderDays: harvest.usage?.orderDays });
    return { harvest, limits, dates: withFittingDays(moved[harvest.id] ?? suggestHarvestDates(initial, values, harvest), limits) };
  });
  const wrong = () => ({
    ...wrongSeason(values),
    ...Object.assign({}, ...moves.map(({ harvest, dates, limits }) => wrongDays(dates, names(harvest.id), limits))),
  });
  const form = useDialogForm(wrong, () => onSave({ ...values, nameFi: values.nameFi.trim(), nameEn: values.nameEn.trim(), notes: values.notes.trim() || null }, moves.map(({ harvest, dates }) => ({ assignmentId: harvest.id, ...loadedOf(harvest), ...dates }))));
  const set = (change: Partial<SeasonFormValues>) => { setValues((current) => ({ ...current, ...change })); form.typed(...Object.keys(change)); };
  return <FormDialog {...dialog} form={form} submitLabel={submitLabel}>
    <SeasonFields values={values} errors={form.errors} limits={seasonLimits(harvests)} opensOn={opensOn} firstFocus={startsOnDays} onChange={set}>
    {moves.length > 0 && <section className="ui-season-moves" aria-label="Harvests to move">
      <p>{moves.length === 1 ? "This harvest does" : "These harvests do"} not fit the new dates. Check the new days; they are saved together with the season.{harvestNote && ` ${harvestNote}`}</p>
      {moves.map(({ harvest, limits, dates }) => {
        const [first, last] = names(harvest.id);
        const error = form.errors[first] ?? form.errors[last];
        const open = openMove === harvest.id;
        const id = `${movesId}-${harvest.id}`;
        return <fieldset key={harvest.id}>
          <legend className="sr-only">{productName(harvest)}</legend>
          <div><AdminProductName color={harvest.product?.color ?? null}>{productName(harvest)}</AdminProductName><small>now {formatRange(harvest)}</small></div>
          <DaysButton name={productName(harvest)} values={dates} open={open} controls={id} invalid={Boolean(error)} describedBy={error && `${id}-error`} onToggle={() => setOpenMove(open ? "" : harvest.id)} />
          {error && <p id={`${id}-error`} className="ui-field-error" role="alert"><TriangleAlert aria-hidden="true" />{error}</p>}
          {open && <div id={id}><AdminCalendar label={`${productName(harvest)} days`} value={dates} limits={limits} onChange={(days) => { setMoved((current) => ({ ...current, [harvest.id]: days })); form.typed(first, last); }} /></div>}
        </fieldset>;
      })}
    </section>}
    </SeasonFields>
    {children}
  </FormDialog>;
}

/** Saves names and days of a season, with the harvests that move along. A refusal names the berries it is about. */
export async function saveSeason(season: SharedSeason, harvests: SeasonAssignment[], values: SeasonSaved, moves: SeasonHarvestMove[]) {
  try { await sendSeasonCommand(`/${encodeURIComponent(season.id)}`, "PATCH", { action: "update", ...loadedOf(season), ...values, ...(moves.length > 0 && { harvests: moves }) }); } catch (error) {
    throw nameProducts(asStaleSeasonForm(error, harvests, moves.map(({ assignmentId }) => assignmentId)), harvests);
  }
}
export const seasonFormValues = ({ nameFi, nameEn, startDate, endDate, notes }: SharedSeason): SeasonFormValues => ({ nameFi, nameEn, startDate, endDate, notes: notes ?? "" });

/** Says why some fields of an open form changed. */
export const LATEST_LOADED = "The latest version is loaded";

/** What another form needs to go on after its season changed. */
export type SeasonChange = { season: DateRange & { nameEn: string }; moves: SeasonHarvestMove[] };

/** The season's own form, on top of a harvest form that needs a day outside the season (#1246). It reads the season again, because that form may be older. */
export function ChangeSeasonDaysDialog({ seasonId, enforced, onSaved, onClose }: { seasonId: string; enforced: boolean; onSaved: (change: SeasonChange) => void; onClose: () => void }) {
  const path = `/api/admin/seasons/${encodeURIComponent(seasonId)}`;
  const { data: loaded, failure, retry } = useAdminListData<SeasonDetail>(path, "season-days", "The season");
  const [latest, setLatest] = useState<SeasonDetail | null>(null);
  const data = latest ?? loaded;
  if (!data) return <AdminDialog title="Change the season’s days" onClose={onClose} onSubmit={onClose}>
    {failure ? <AdminNote kind="blocking-error" title="The season did not load." text={formatAdminQueryError(failure, "The season did not load")} action={<AdminButton size="small" onClick={retry}>Try again</AdminButton>} /> : <p role="status">Loading the season</p>}
  </AdminDialog>;
  const { season, assignments } = data;
  return <SeasonFormDialog title={`Edit ${season.nameEn}`} description="Save it to go on with the form behind this one." startsOnDays harvests={assignments} harvestNote={enforced ? undefined : SALE_DATES_WARNING} initial={seasonFormValues(season)} submitLabel="Save season" onClose={onClose} onLoadLatest={async () => { setLatest(await adminRequest<SeasonDetail>(path)); showAdminToast(LATEST_LOADED); }} onSave={async (values, moves) => {
    await saveSeason(season, assignments, values, moves);
    onSaved({ season: values, moves });
  }} />;
}

type DuplicateSeasonValues = SeasonSaved & { copyProducts: boolean; copyTargets: boolean };

/** Duplicating a season: its new names and dates, and what to copy (#788). */
export function DuplicateSeasonDialog({ name, completed, onSave, ...dialog }: Pick<DialogProps, "onClose"> & { name: string; /** Its button said Copy to next year. */ completed: boolean; initial: SeasonFormValues; onSave: (values: DuplicateSeasonValues) => Promise<void> }) {
  const [copyProducts, setCopyProducts] = useState(true);
  const [targets, setTargets] = useState(true);
  const copyTargets = copyProducts && targets;
  return <SeasonFormDialog {...dialog} title={completed ? `Copy ${name} to next year` : `Duplicate ${name}`} description="The copy starts as upcoming. Orders and litres are not copied, and nothing changes in what sells now." submitLabel={completed ? "Copy season" : "Duplicate season"} onSave={(values) => onSave({ ...values, copyProducts, copyTargets })}>
    <div>
      <Check checked={copyProducts} onChange={setCopyProducts}>Copy the berries, with their days moved along</Check>
      <Check checked={copyTargets} disabled={!copyProducts} onChange={setTargets}>Copy their targets</Check>
    </div>
  </SeasonFormDialog>;
}

export type HarvestStart = Loaded & { assignmentId: string };
const from = (harvest: SeasonAssignment) => formatStorefrontDate(harvest.startDate, "en", { day: "numeric", month: "long" });

/** Starting a season has three names, by where it starts from; the button, the dialog and the message all use the same one (#827). */
export function startCopy({ status }: SharedSeason) {
  if (status === "PAUSED") return { verb: "Resume", past: "resumed", not: "Keep paused" };
  return status === "COMPLETED" ? { verb: "Reopen", past: "reopened", not: "Keep completed" } : { verb: "Start", past: "started", not: "Not yet" };
}

/**
 * Starts a season together with the berries staff choose (#821), and names every gap first. Upcoming berries are ticked
 * when the season starts for the first time; resuming or reopening it changes no berry unless staff tick it. `season`
 * and `harvests` are the records the dialog opened with, or loaded since.
 */
export function StartSeasonDialog({ season, harvests, enforced, canPlanCapacity, today, onSave, onClose, onLoadLatest }: { season: SharedSeason; harvests: SeasonAssignment[]; enforced: boolean; canPlanCapacity: boolean; today: string; onSave: (starts: HarvestStart[], notReady: string[]) => Promise<void>; onClose: () => void; onLoadLatest: () => Promise<void> }) {
  const running = harvests.filter((harvest) => !harvest.archivedAt && harvest.status !== "COMPLETED" && harvest.sale.state !== "ENDED");
  const [chosen, setChosen] = useState<string[]>(() => season.status === "UPCOMING" ? running.filter((harvest) => harvest.status === "UPCOMING").map(({ id }) => id) : []);
  const [base, setBase] = useState(harvests);
  if (harvests !== base) {
    setBase(harvests);
    // A tick was about the state staff saw: a berry somebody else paused since must not start with it (#1301).
    setChosen(chosen.filter((id) => harvests.find((harvest) => harvest.id === id)?.status === base.find((harvest) => harvest.id === id)?.status));
  }
  const starts = running.filter((harvest) => harvest.status !== "ACTIVE" && chosen.includes(harvest.id));
  const sells = (harvest: SeasonAssignment) => harvest.status === "ACTIVE" || chosen.includes(harvest.id);
  const notReady = running.filter((harvest) => sells(harvest) && gapsAfterSeasonStart(harvest.sale).length > 0);
  const form = useDialogForm(() => ({}), () => onSave(starts.map((harvest) => ({ assignmentId: harvest.id, ...loadedOf(harvest) })), notReady.map(productName)));
  const { verb, not } = startCopy(season);
  const reasons = notReady.map((harvest) => `${productName(harvest)}: ${gapReasons(gapsAfterSeasonStart(harvest.sale))}.`);
  const [reason] = notReady.map((harvest) => gapReasons(gapsAfterSeasonStart(harvest.sale)));

  return <FormDialog title={`${verb} ${season.nameEn}?`} form={form} submitLabel={`${verb} season`} cancelLabel={not} onClose={onClose} onLoadLatest={onLoadLatest}
    description={enforced ? "Customers can reserve its harvest days as soon as it starts." : season.status === "PAUSED" ? "Customers can order its days again." : "Seasons do not control sales yet: customers can already order its days that have litres."}>
    {notReady.length > 0 && <AdminNote kind="blocking-warning" title={notReady.length === 1 ? `${productName(notReady[0])} cannot be ordered yet.` : `${notReady.length} berries cannot be ordered yet.`} text={notReady.length === 1 ? `${reason[0].toUpperCase()}${reason.slice(1)}.` : reasons.join(" ")} />}
    {running.length > 0 && <ul className="ui-season-starts" aria-label="Berries in this season">{running.map((harvest) => {
      const gaps = gapsAfterSeasonStart(harvest.sale);
      const ready = sells(harvest) && gaps.length === 0;
      const name = <>{productName(harvest)}<small>, from {from(harvest)}{harvest.status === "PAUSED" && `, paused${harvest.pauseReason ? `: ${harvest.pauseReason}` : ""}`}</small></>;
      return <li key={harvest.id} data-ready={ready || undefined}>
        {harvest.status === "ACTIVE" ? <span>{name}</span> : <Check checked={chosen.includes(harvest.id)} disabled={form.busy} onChange={(checked) => setChosen((current) => checked ? [...current, harvest.id] : current.filter((id) => id !== harvest.id))}>{name}</Check>}
        {canPlanCapacity && gaps.some((gap) => gap === "NO_CAPACITY" || gap === "NO_OPEN_DAY") && <AdminButtonLink size="small" href={availabilityHref(harvest, today, true)}>Plan litres</AdminButtonLink>}
        {sells(harvest) && (ready ? <CircleCheck role="img" aria-label="Ready" /> : <TriangleAlert role="img" aria-label="Cannot be ordered yet" />)}
      </li>;
    })}</ul>}
    {running.some((harvest) => harvest.status !== "ACTIVE") && <p className="ui-field-hint">A berry you leave out keeps its state.{!enforced && ` ${SALE_DATES_WARNING}`}</p>}
  </FormDialog>;
}

/** Pausing a season or one harvest: what stops, and why (#779). A pause stops every new order, whether or not seasons control sales (#757). */
export function PauseDialog({ submitLabel, onSave, children, ...dialog }: DialogProps & { submitLabel: string; onSave: (reason: string) => Promise<void>; children?: ReactNode }) {
  const [reason, setReason] = useState("");
  const form = useDialogForm(() => reason.trim().length < 2 ? { reason: "Write a short reason. It is kept in the audit log." } : {}, () => onSave(reason.trim()));
  return <FormDialog {...dialog} form={form} submitLabel={submitLabel} cancelLabel="Keep running">
    <ReasonField value={reason} error={form.errors.reason} onChange={(value) => { setReason(value); form.typed("reason"); }} />
    <AdminNote kind="blocking-warning" text="Nobody can place a new order for these days until you resume, not even staff by phone. Orders you already have can still be picked and handed over, but not made larger." />
    {children}
  </FormDialog>;
}
const ReasonField = ({ value, error, onChange }: { value: string; error?: string; onChange: (reason: string) => void }) =>
  <AdminField label="Reason" error={error} hint="Staff see it. Do not write customer details.">{(control) => <input {...control} name="reason" autoComplete="off" maxLength={500} placeholder="Heavy rain this week" value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;

/* Harvests */

type HarvestValues = DateRange & { status: SeasonStatus; target: string; notes: string };
/** Starts with the free days it gets, or with none. */
export const newHarvest = (free: DateRange | null): HarvestValues & LitresValues => ({ ...(free ?? NO_DAYS), status: "UPCOMING", target: "", notes: "", ...NO_LITRES });
export const harvestValues = (harvest: Omit<SeasonAssignment, "product">): HarvestValues => ({ startDate: harvest.startDate, endDate: harvest.endDate, status: harvest.status, target: harvest.targetVolumeMl === null ? "" : litresText(harvest.targetVolumeMl), notes: harvest.notes ?? "" });
export const harvestPayload = ({ startDate, endDate, status, target, notes }: HarvestValues) => ({ startDate, endDate, status, targetVolumeMl: target.trim() ? parseLitres(target) : null, notes: notes.trim() || null });
const wrongTarget = (target: string): Errors => target.trim() && !parseLitres(target) ? { targetVolumeMl: "Write the litres, such as 900." } : {};
export const wrongHarvest = (values: HarvestValues, limits: CalendarLimits): Errors => ({ ...wrongDays(values, DAY_NAMES, limits), ...wrongTarget(values.target) });

const TARGET_HELP = "What you hope to sell. It limits nothing: the litres you plan for each day do.";

type HarvestChange = (change: Partial<HarvestValues>, names?: readonly string[]) => void;

export const HarvestDaysField = ({ onChange, ...field }: { values: DateRange; limits: CalendarLimits; errors: Errors; firstFocus?: boolean; onChange: HarvestChange; onSeasonDays?: () => void }) =>
  <DaysField {...field} label="First and last harvest day" onChange={(days) => onChange(days, DAY_NAMES)} />;

const TargetField = ({ value, error, autoFocus, onChange }: { value: string; error?: string; autoFocus?: boolean; onChange: HarvestChange }) =>
  <AdminField label="Target, litres" optional help={TARGET_HELP} error={error}>{(control) => <input {...control} name="target" autoFocus={autoFocus} inputMode="decimal" autoComplete="off" value={value} onChange={(event) => onChange({ target: event.target.value }, ["targetVolumeMl"])} />}</AdminField>;

/** What a new harvest seldom needs, behind a link. `berry` tells the links of several berries apart. */
export function TargetAndNote({ values, errors, berry, onChange }: { values: HarvestValues; errors: Errors; berry?: string; onChange: HarvestChange }) {
  const [open, setOpen] = useState(false);
  if (!open) return <div><AdminButton kind="quiet" size="small" className="ui-season-link" aria-label={berry && `Add a target or a note for ${berry}`} onClick={() => setOpen(true)}>Add a target or a note</AdminButton></div>;
  return <div className="ui-season-more" role={berry ? "group" : undefined} aria-label={berry && `${berry}, target and note`}>
    <TargetField value={values.target} error={errors.targetVolumeMl} autoFocus onChange={onChange} />
    <NoteField value={values.notes} error={errors.notes} onChange={(notes) => onChange({ notes })} />
  </div>;
}

/** Changes one harvest. `onSave` gets the version it is about, which the season's form can have moved on. Another `harvest` is its latest version. */
export function HarvestDialog({ harvest, berry, season: opened, others, enforced, onSave, onSeasonSaved, ...dialog }: Omit<DialogProps, "description"> & { harvest: Omit<SeasonAssignment, "product">; berry: string; season: SharedSeason | null; /** The berry's other harvests. */ others: HeldDays[]; enforced: boolean; onSave: (payload: ReturnType<typeof harvestPayload> & { reason?: string } & Loaded) => Promise<void>; onSeasonSaved: () => void }) {
  const [season, setSeason] = useState<SeasonChange["season"] | null>(opened);
  /** The harvest as last saved: its version and its days. */
  const [saved, setSaved] = useState({ loaded: loadedOf(harvest), days: harvest as DateRange });
  const [changing, setChanging] = useState(false);
  const [values, setValues] = useState(() => harvestValues(harvest));
  const [reason, setReason] = useState("");
  const pausing = values.status === "PAUSED" && harvest.status !== "PAUSED";
  const limitsIn = (parent: typeof season) => harvestLimits({ season: parent, berry, others, orderDays: harvest.usage?.orderDays });
  const limits = limitsIn(season);
  const [base, setBase] = useState(harvest);
  if (harvest !== base) {
    setBase(harvest);
    setSeason(opened);
    setSaved({ loaded: loadedOf(harvest), days: harvest });
    setValues(withFittingDays(onLatestVersion(values, { ...harvestValues(base), startDate: saved.days.startDate, endDate: saved.days.endDate }, harvestValues(harvest)), limitsIn(opened)));
  }
  const form = useDialogForm(() => ({ ...wrongHarvest(values, limits), ...(pausing && reason.trim().length < 2 && { reason: "Write a short reason. It is kept in the audit log." }) }), () => onSave({ ...harvestPayload(values), ...(pausing && { reason: reason.trim() }), ...saved.loaded }));
  const set = (change: Partial<HarvestValues>, names: readonly string[] = Object.keys(change)) => { setValues((current) => ({ ...current, ...change })); form.typed(...names); };
  function seasonSaved({ season: changed, moves }: SeasonChange) {
    setChanging(false);
    setSeason(changed);
    // Our own move made the next version. After somebody else's change the versions differ, and saving says so.
    const move = moves.find(({ assignmentId, expectedVersion }) => assignmentId === harvest.id && expectedVersion === saved.loaded.expectedVersion);
    if (move) setSaved({ loaded: { expectedVersion: move.expectedVersion + 1 }, days: move });
    // Days nobody changed here follow what was just saved in the season's form.
    const days = move && values.startDate === saved.days.startDate && values.endDate === saved.days.endDate ? { startDate: move.startDate, endDate: move.endDate } : {};
    setValues((current) => withFittingDays({ ...current, ...days }, limitsIn(changed)));
    form.typed(...DAY_NAMES);
    onSeasonSaved();
  }
  return <>
    <FormDialog {...dialog} description={enforced ? undefined : SALE_DATES_WARNING} form={form} submitLabel="Save harvest">
      <HarvestDaysField values={values} limits={limits} errors={form.errors} firstFocus onChange={set} onSeasonDays={() => setChanging(true)} />
      <TargetField value={values.target} error={form.errors.targetVolumeMl} onChange={set} />
      <AdminField label="State" error={form.errors.status}>{(control) => <AdminSelect {...control} value={values.status} onChange={(event) => set({ status: event.target.value as SeasonStatus })}>{(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] as const).map((status) => <option key={status} value={status}>{SEASON_STATUS_LABELS[status]}</option>)}</AdminSelect>}</AdminField>
      {pausing && <ReasonField value={reason} error={form.errors.reason} onChange={(value) => { setReason(value); form.typed("reason"); }} />}
      {values.status === "COMPLETED" && harvest.status !== "COMPLETED" && <PeopleWaitingNote count={harvest.peopleWaiting} productId={harvest.productId} />}
      <NotesField value={values.notes} error={form.errors.notes} onChange={(notes) => set({ notes })} />
    </FormDialog>
    {changing && opened && <ChangeSeasonDaysDialog seasonId={opened.id} enforced={enforced} onClose={() => setChanging(false)} onSaved={seasonSaved} />}
  </>;
}

/** Archive and delete confirmations; they offer no confirm button while orders or planned litres stand in the way. */
export function CloseHarvestDialog({ action, name, removal, harvest, enforced, onCancel, onConfirm }: { action: "archive" | "remove"; /** The harvest in a title, such as "the raspberry harvest". */ name: string; removal: { title: string; text: string; label: string }; harvest: Omit<SeasonAssignment, "product">; enforced: boolean; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const used = action === "remove" ? removalBlockers(harvest) : [];
  const unfinished = action === "archive" && Boolean(harvest.usage?.hasUnfinishedOrders);
  const warning = enforced ? "" : ` ${SALE_DATES_WARNING}`;
  const blocker = unfinished ? "Finish or cancel its open orders first."
    : used.length > 0 ? `It has ${used.join(" and ")}, so it cannot be deleted. ${harvest.usage?.hasOrders ? "Archive the harvest instead to keep its history." : "Set its days to 0 L in Availability first, or archive the harvest."}` : "";
  return <AdminConfirmDialog open title={action === "archive" ? `Archive ${name}?` : removal.title} description={action === "archive" ? `Its days, orders and litres stay for history, but it cannot be changed again.${enforced ? " It takes no new orders." : warning}` : `${removal.text}${warning}`}
    confirmLabel={action === "archive" ? "Archive harvest" : removal.label} cancelLabel={blocker ? "Close" : "Keep it"} destructive blocked={blocker !== ""} onCancel={onCancel} onConfirm={onConfirm}>
    {blocker && <AdminNote kind="blocking-warning" text={blocker} />}
  </AdminConfirmDialog>;
}

export type ProductOption = Awaited<ReturnType<typeof listSeasonProductOptions>>[number];

export const optionName = (product: ProductOption) => product.nameEn || product.nameFi;

export type NewHarvest = ReturnType<typeof newHarvest>;
/** What to fix before a berry can join, and at which of its fields. */
type BerryProblem = { field: "days" | "litres" | "target"; text: string };

/** Days taken since they were chosen, else why the server refused the berry. */
export function refusedDays(values: NewHarvest, { taken = [] }: CalendarLimits, failure: FormFailure | undefined): BerryProblem | undefined {
  const holder = values.endDate && taken.find((harvest) => overlaps(harvest, values));
  if (holder) return { field: "days", text: `These days are taken. ${holder.by} on ${shortRange(holder.startDate, holder.endDate)}.` };
  return failure && { field: "days", text: Object.values(failure.fields).join(". ") || failure.message };
}

/** What a chosen berry still lacks before it can be saved, at the first field to fix. */
export function missingForBerry(values: NewHarvest, limits: CalendarLimits, canPlanLitres: boolean, today: string): BerryProblem | undefined {
  const { startDate, endDate, targetVolumeMl } = wrongHarvest(values, limits);
  const days = startDate ?? endDate;
  const litres = canPlanLitres ? wrongLitres(values, today).litres : undefined;
  return days ? { field: "days", text: days } : litres ? { field: "litres", text: litres } : targetVolumeMl ? { field: "target", text: targetVolumeMl } : undefined;
}

/** A refused or unanswered save of berries: `title` and `text` for the note on top, and the one chosen berry the server refused, whose row shows `message`. */
export type BerryFailure = FormFailure & { title: string; text: string; productId?: string };

/** Without an answer (or a 5xx) the berries may be saved: the note then has the `unknown` title, and `next` says what to do. Only a request with an idempotency key may call trying again safe. */
export function berryFailure(error: unknown, chosen: ProductOption[], titles: { refused: string; unknown: string; next: string }): BerryFailure {
  const productId = error instanceof AdminRequestError ? (error.detail as { productId?: string } | null | undefined)?.productId : undefined;
  const known = chosen.some(({ id }) => id === productId) ? productId : undefined;
  const failure = toFormFailure(error);
  if (!(error instanceof AdminRequestError) || error.status >= 500) {
    const message = `The shop did not answer. ${titles.next}${error instanceof AdminRequestError && error.correlationId ? ` (Reference: ${error.correlationId})` : ""}`;
    return { ...failure, message, title: titles.unknown, text: message };
  }
  return { ...failure, productId: known, title: titles.refused, text: known ? "See the reason below, then try again." : failure.message };
}

/** The list of berries to choose from, under one header row. */
export function BerryList({ canPlanLitres, children }: { canPlanLitres: boolean; children: ReactNode }) {
  return <div className="ui-season-add" data-litres={canPlanLitres || undefined}>
    <div className="ui-season-add-head" aria-hidden="true"><span>Berry</span><span>Days</span>{canPlanLitres && <><span>Litres / day</span><span>On</span></>}</div>
    {children}
  </div>;
}

/** Adds several berries at once, each with its own days and litres: all of them or none. After a refusal every choice stays, with the reason at the berry it is about. */
export function AddBerriesDialog({ season: opened, enforced, canPlanLitres, today, onAdded, onSeasonSaved, onClose }: { season: SharedSeason; enforced: boolean; canPlanLitres: boolean; today: string; onAdded: (names: string[]) => void; onSeasonSaved: () => void; onClose: () => void }) {
  const [season, setSeason] = useState<SeasonChange["season"]>(opened);
  const options = useAdminListData<ProductOption[]>(`/api/admin/seasons/${encodeURIComponent(opened.id)}/product-options`, "season-product-options", "The products");
  const [selected, setSelected] = useState<Record<string, NewHarvest>>({});
  const [openId, setOpenId] = useState("");
  const [changing, setChanging] = useState(false);
  /** Follows the litres until staff choose. */
  const [startNow, setStartNow] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<BerryFailure | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const products = options.data;
  const chosen = products?.filter(({ id }) => selected[id]) ?? [];
  const limitsOf = (product: ProductOption, parent = season) => harvestLimits({ season: parent, berry: optionName(product), others: product.harvests });
  const planOf = ({ id }: ProductOption) => canPlanLitres && selected[id] ? litresPlan(selected[id], today) : null;
  const plans = chosen.map(planOf);
  const tooMany = tooManyLitres(plans);
  const starts = opened.status === "ACTIVE" && (startNow ?? plans.some((plan) => plan !== null));
  const missing = (product: ProductOption) => missingForBerry(selected[product.id], limitsOf(product), canPlanLitres, today);
  const problem = (product: ProductOption) => refusedDays(selected[product.id], limitsOf(product), failure?.productId === product.id ? failure : undefined) ?? (tried ? missing(product) : undefined);

  /** Undefined values take the berry out again. A refusal was about the old values, so it goes with them. */
  function change(id: string, values: NewHarvest | undefined) {
    setSelected((current) => values ? { ...current, [id]: values } : Object.fromEntries(Object.entries(current).filter(([other]) => other !== id)));
    if (failure?.productId === id) setFailure(null);
  }

  function seasonSaved({ season: saved }: SeasonChange) {
    setChanging(false);
    setSeason(saved);
    setSelected((current) => Object.fromEntries(Object.entries(current).map(([id, values]) => {
      const product = products?.find((one) => one.id === id);
      return [id, product ? withFittingDays(values, limitsOf(product, saved)) : values];
    })));
    setFailure(null);
    // Other harvests can hold days that are new in the season.
    options.reload();
    onSeasonSaved();
  }

  async function submit() {
    setTried(true);
    setFailure(null);
    if (!chosen.length || tooMany || chosen.some((product) => refusedDays(selected[product.id], limitsOf(product), undefined) || missing(product))) return showFirst();
    setBusy(true);
    try {
      await sendSeasonCommand(`/${encodeURIComponent(opened.id)}/products`, "POST", { items: chosen.map((product) => ({ productId: product.id, ...harvestPayload({ ...selected[product.id], status: starts ? "ACTIVE" : "UPCOMING" }), ...litresPayload(planOf(product)) })) });
      onAdded(chosen.map(optionName));
    } catch (error) {
      // The request has no idempotency key, so after no answer staff check the season first.
      const refused = berryFailure(error, chosen, { refused: "Nothing was added.", unknown: "It is not known if the berries were added.", next: "Check the season before you try again." });
      setFailure(refused);
      setBusy(false);
      if (refused.productId) showFirst();
    }
  }

  const empty = products?.length === 0;
  return <><AdminDialog title="Add berries" description={`The season runs ${seasonDates(season)}.`} busy={busy} cancelLabel={empty ? "Close" : undefined} onClose={onClose} onSubmit={() => void submit()}
    actions={empty || !products ? undefined : <AdminButton type="submit" kind="main" saving={busy} aria-disabled={!chosen.length || undefined}>{chosen.length > 1 ? `Add ${chosen.length} berries` : "Add berry"}</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
    {options.failure && <AdminNote kind="blocking-error" title="The products did not load." text={formatAdminQueryError(options.failure, "The products did not load")} action={<AdminButton size="small" onClick={options.retry}>Try again</AdminButton>} />}
    {!products && !options.failure && <p role="status">Loading the products</p>}
    {empty && <p>Every berry is already in this season. To sell one of them on more days, choose Edit days in the menu beside it.</p>}
    {products && products.length > 0 && <BerryList canPlanLitres={canPlanLitres}>
      {products.map((product) => <BerryRow key={product.id} product={product} values={selected[product.id]} limits={limitsOf(product)} plan={planOf(product)} canPlanLitres={canPlanLitres} problem={selected[product.id] && problem(product)} disabled={busy} open={openId === product.id} onToggle={() => setOpenId(openId === product.id ? "" : product.id)} onChange={(values) => change(product.id, values)} onSeasonDays={() => setChanging(true)} />)}
    </BerryList>}
    {tooMany && <AdminNote kind="blocking-error" title="Too many litres for one save." text={tooMany} />}
    {products && products.length > 0 && opened.status === "ACTIVE" && <Check checked={starts} disabled={busy} onChange={setStartNow}>Start {chosen.length === 1 ? "it" : "them"} at once</Check>}
    {!enforced && !empty && <p className="ui-field-hint">{SALE_DATES_WARNING}</p>}
  </AdminDialog>
  {changing && <ChangeSeasonDaysDialog seasonId={opened.id} enforced={enforced} onClose={() => setChanging(false)} onSaved={seasonSaved} />}</>;
}

/** One berry in a list of berries to add: ticked, with its days, litres and weekdays. `note` says what happened to its days. */
export function BerryRow({ product, values, limits, plan, canPlanLitres, problem, note, disabled, open, onToggle, onChange, onSeasonDays }: { product: ProductOption; values: NewHarvest | undefined; limits: CalendarLimits; plan: ReturnType<typeof litresPlan>; canPlanLitres: boolean; problem: BerryProblem | undefined; note?: string; disabled: boolean; open: boolean; onToggle: () => void; onChange: (values: NewHarvest | undefined) => void; onSeasonDays: () => void }) {
  const name = optionName(product);
  const id = `season-add-${product.id}`;
  const free = wholeSeason(limits);
  const at = (field: BerryProblem["field"]) => problem?.field === field;
  return <fieldset data-chosen={values ? true : undefined}>
    <legend className="sr-only">{name}</legend>
    <Check checked={Boolean(values)} disabled={disabled || (!free && !values)} onChange={(checked) => onChange(checked && free ? newHarvest(free) : undefined)}><AdminProductName color={product.color}>{name}</AdminProductName></Check>
    {values && <div className="ui-season-days"><span aria-hidden="true">Days</span><DaysButton name={name} values={values} open={open} controls={`${id}-days`} disabled={disabled} invalid={at("days")} describedBy={at("days") ? `${id}-problem` : undefined} onToggle={onToggle} /></div>}
    {values && canPlanLitres && <>
      <label><span>Litres per day</span><input className="ui-control" disabled={disabled} aria-invalid={at("litres") || undefined} aria-describedby={`${id}-${at("litres") ? "problem" : "litres"}`} inputMode="decimal" autoComplete="off" value={values.litres} onChange={(event) => onChange({ ...values, litres: event.target.value })} /></label>
      <label><span>On</span><AdminSelect disabled={disabled} value={values.on} onChange={(event) => onChange({ ...values, on: event.target.value as LitresValues["on"] })}><LitresDaysOptions /></AdminSelect></label>
    </>}
    {problem && problem.field !== "target" && <p id={`${id}-problem`} className="ui-field-error" role="alert"><TriangleAlert aria-hidden="true" />{problem.text}</p>}
    {values && note && <p className="ui-field-hint">{note}</p>}
    {!values && !free && <p className="ui-field-hint">{noFreeDay(limits)}</p>}
    {values && open && <div id={`${id}-days`}><AdminCalendar label={`${name} days`} value={values} limits={limits} onChange={(days) => onChange({ ...values, ...days })} onSeasonDays={onSeasonDays} /></div>}
    {values && canPlanLitres && !at("litres") && <p id={`${id}-litres`} className="ui-field-hint" role="status">{litresSummary(plan)}</p>}
    {values && <div className="ui-season-wide"><SoldTwiceNote berry={name} plan={plan} reservations={product.legacyReservations} /><TargetAndNote berry={name} values={values} errors={at("target") ? { targetVolumeMl: problem!.text } : {}} onChange={(change) => onChange({ ...values, ...change })} /></div>}
  </fieldset>;
}

/** What a pause and a completion do, which depends on whether seasons control sales. */
export function HowSeasonsWorkDialog({ enforced, onClose }: { enforced: boolean; onClose: () => void }) {
  const facts: Array<[string, string]> = [
    ["1. Name and dates", "The season is not on sale yet."],
    ["2. Berries", "Each berry has its own harvest days inside the season."],
    ["3. Litres", `${enforced ? "Plan them with each berry, or change single days in Availability." : "Plan them for each day in Availability."} A day without litres cannot be ordered.`],
    ["4. Start", enforced ? "Customers can order a berry when both the season and its harvest have started." : "Seasons do not control sales yet: a day with litres sells before the season starts too."],
    ["Pause", "Stops every new order on its days, also by phone. Orders you already have go on."],
    ["Complete", enforced ? "Stops new orders and new plans. All its orders must be finished first." : "Does not stop orders yet. All its orders must be finished first."],
    ...(enforced ? [] : [["Changing a harvest", "Can move the dates the berry sells on, and close days outside them."] as [string, string]]),
  ];
  return <AdminDialog title="How seasons work" onClose={onClose} onSubmit={onClose} cancelLabel={null} actions={<AdminButton type="submit" kind="main">Close</AdminButton>}>
    <dl className="ui-season-facts">{facts.map(([term, text]) => <div key={term}><dt>{term}</dt><dd>{text}</dd></div>)}</dl>
  </AdminDialog>;
}
