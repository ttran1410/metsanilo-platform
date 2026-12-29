"use client";

import { useState, type ReactNode } from "react";
import { CircleCheck, TriangleAlert } from "lucide-react";
import type { listSeasonProductOptions } from "@/domain/shared-seasons";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { formatStorefrontDate } from "@/lib/format";
import { litresText, parseLitres } from "../availability/day-model";
import { AdminRequestError } from "../shared/admin-response";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminField, AdminProductName, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminConfirmDialog, AdminDialog } from "../ui/primitives";
import {
  availabilityHref, dayOrderError, formatRange, gapReasons, gapsAfterSeasonStart, leftOutHarvests, productName, removalBlockers, SALE_DATES_WARNING, SEASON_STATUS_LABELS, seasonDates, sendSeasonCommand, suggestHarvestDates, toFormFailure,
  type DateRange, type FormFailure, type SeasonAssignment, type SeasonStatus, type SharedSeason,
} from "./season-model";

/** Every form about a season or a harvest. A refused save keeps what was typed. */

type Errors = Record<string, string | undefined>;
type DialogProps = { title: string; description?: string; /** After someone else's change. */ onLoadLatest?: () => void; onClose: () => void };

/** Once the messages are on the page. */
const showFirst = () => setTimeout(() => document.querySelector<HTMLElement>(':is(.ui-season-form, .ui-season-add) [aria-invalid="true"]')?.focus());

/** `busy` stays on after success, because the dialog then closes or the page changes and must not save twice. */
export function useDialogForm(wrong: () => Errors, save: () => Promise<void>) {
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
      const refused = toFormFailure(error);
      setFailure(refused);
      setBusy(false);
      if (Object.keys(refused.fields).length > 0) showFirst();
    }
  }
  /** What the server refused was about the old value. */
  const typed = (...names: string[]) => setFailure((current) => current && names.some((name) => name in current.fields) ? { ...current, fields: Object.fromEntries(Object.entries(current.fields).filter(([name]) => !names.includes(name))) } : current);
  return { errors: { ...failure?.fields, ...(tried && wrong()) } as Errors, failure, busy, submit, typed };
}

export function FormDialog({ title, description, onClose, onLoadLatest, form, submitLabel, cancelLabel, blocked = false, children }: DialogProps & { form: ReturnType<typeof useDialogForm>; submitLabel: string; cancelLabel?: string; blocked?: boolean; children?: ReactNode }) {
  const { failure, busy } = form;
  return <AdminDialog title={title} description={description} busy={busy} cancelLabel={cancelLabel} onClose={onClose} onSubmit={() => { if (!blocked) void form.submit(); }} actions={<AdminButton type="submit" kind="main" saving={busy} disabled={blocked}>{submitLabel}</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title="Not saved." text={failure.message} action={failure.stale && onLoadLatest && <AdminButton size="small" onClick={onLoadLatest}>Load the latest version</AdminButton>} />}
    <div className="ui-season-form">{children}</div>
  </AdminDialog>;
}

const SEASON_DAYS = ["First day", "Last day"] as const;
const HARVEST_DAYS = ["First harvest day", "Last harvest day"] as const;

function wrongDays(labels: readonly [string, string], { startDate, endDate }: DateRange, names: readonly [string, string] = ["startDate", "endDate"]): Errors {
  return {
    ...(!isSupportedCalendarDate(startDate) && { [names[0]]: `Choose the ${labels[0].toLowerCase()}.` }),
    ...(!isSupportedCalendarDate(endDate) ? { [names[1]]: `Choose the ${labels[1].toLowerCase()}.` } : dayOrderError(labels, { startDate, endDate }) && { [names[1]]: dayOrderError(labels, { startDate, endDate }) }),
  };
}

/** A first and a last day. The wrong order shows at once, at the last day (#827). */
function DayFields({ labels, names = ["startDate", "endDate"], values, errors, onChange }: { labels: readonly [string, string]; names?: readonly [string, string]; values: DateRange; errors: Errors; onChange: (days: Partial<DateRange>) => void }) {
  return <div className="ui-season-pair">
    <AdminField label={labels[0]} error={errors[names[0]]}>{(control) => <input {...control} type="date" max="9999-12-31" value={values.startDate} onChange={(event) => onChange({ startDate: event.target.value })} />}</AdminField>
    <AdminField label={labels[1]} error={dayOrderError(labels, values) ?? errors[names[1]]}>{(control) => <input {...control} type="date" min={values.startDate} max="9999-12-31" value={values.endDate} onChange={(event) => onChange({ endDate: event.target.value })} />}</AdminField>
  </div>;
}

/** Staff seldom write one, so it opens from a link. */
function NotesField({ value, error, onChange }: { value: string; error?: string; onChange: (notes: string) => void }) {
  const [open, setOpen] = useState(value !== "");
  if (!open) return <div><AdminButton kind="quiet" size="small" className="ui-season-link" onClick={() => setOpen(true)}>Add a note for staff</AdminButton></div>;
  return <AdminField label="Note for staff" optional error={error}>{(control) => <textarea {...control} rows={2} maxLength={2000} autoFocus={!value} value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;
}

export const Check = ({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) =>
  <label className="ui-season-check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;

/* Seasons */

type SeasonFormValues = { nameFi: string; nameEn: string; startDate: string; endDate: string; notes: string };
type SeasonHarvestMove = DateRange & { assignmentId: string; expectedVersion: number };

/**
 * Names, dates and notes of a season; used to create, duplicate and edit one. When editing, `harvests` that the new
 * dates leave out get their own dates here, because neither can be saved without the other (#710).
 */
export function SeasonFormDialog({ initial, submitLabel, harvests = [], harvestNote, onSave, children, ...dialog }: DialogProps & { initial: SeasonFormValues; submitLabel: string; children?: ReactNode; harvests?: SeasonAssignment[]; harvestNote?: string; onSave: (values: Omit<SeasonFormValues, "notes"> & { notes: string | null }, moves: SeasonHarvestMove[]) => Promise<void> }) {
  const [values, setValues] = useState(initial);
  // Only dates staff typed; the others keep following the season dates.
  const [moved, setMoved] = useState<Record<string, Partial<DateRange>>>({});
  const moves = leftOutHarvests(values, harvests).map((harvest) => ({ harvest, dates: { ...suggestHarvestDates(initial, values, harvest), ...moved[harvest.id] } }));
  const names = (id: string) => [`harvests.${id}.startDate`, `harvests.${id}.endDate`] as const;
  const wrong = () => ({
    ...(values.nameFi.trim().length < 2 && { nameFi: "Write the name in Finnish." }), ...(values.nameEn.trim().length < 2 && { nameEn: "Write the name in English." }),
    ...wrongDays(SEASON_DAYS, values),
    ...Object.assign({}, ...moves.map(({ harvest, dates }) => wrongDays(HARVEST_DAYS, dates, names(harvest.id)))),
  });
  const form = useDialogForm(wrong, () => onSave({ ...values, nameFi: values.nameFi.trim(), nameEn: values.nameEn.trim(), notes: values.notes.trim() || null }, moves.map(({ harvest, dates }) => ({ assignmentId: harvest.id, expectedVersion: harvest.version, ...dates }))));
  const set = (change: Partial<SeasonFormValues>) => { setValues((current) => ({ ...current, ...change })); form.typed(...Object.keys(change)); };
  return <FormDialog {...dialog} form={form} submitLabel={submitLabel}>
    <div className="ui-season-pair">
      <AdminField label="Name in Finnish" error={form.errors.nameFi}>{(control) => <input {...control} name="nameFi" autoComplete="off" lang="fi" placeholder="Kesä 2027" maxLength={120} value={values.nameFi} onChange={(event) => set({ nameFi: event.target.value })} />}</AdminField>
      <AdminField label="Name in English" error={form.errors.nameEn}>{(control) => <input {...control} name="nameEn" autoComplete="off" lang="en" placeholder="Summer 2027" maxLength={120} value={values.nameEn} onChange={(event) => set({ nameEn: event.target.value })} />}</AdminField>
    </div>
    <DayFields labels={SEASON_DAYS} values={values} errors={form.errors} onChange={set} />
    {moves.length > 0 && <section className="ui-season-moves" aria-label="Harvests to move">
      <p>{moves.length === 1 ? "This harvest does" : "These harvests do"} not fit the new dates. Check the new days; they are saved together with the season.{harvestNote && ` ${harvestNote}`}</p>
      {moves.map(({ harvest, dates }) => <fieldset key={harvest.id}>
        <legend><AdminProductName color={harvest.product?.color ?? null}>{productName(harvest)}</AdminProductName><small>now {formatRange(harvest)}</small></legend>
        <DayFields labels={HARVEST_DAYS} names={names(harvest.id)} values={dates} errors={form.errors} onChange={(days) => { setMoved((current) => ({ ...current, [harvest.id]: { ...current[harvest.id], ...days } })); form.typed(...names(harvest.id)); }} />
      </fieldset>)}
    </section>}
    <NotesField value={values.notes} error={form.errors.notes} onChange={(notes) => set({ notes })} />
    {children}
  </FormDialog>;
}

type DuplicateSeasonValues = Parameters<Parameters<typeof SeasonFormDialog>[0]["onSave"]>[0] & { copyProducts: boolean; copyTargets: boolean };

/** Duplicating a season: its new names and dates, and what to copy (#788). */
export function DuplicateSeasonDialog({ name, onSave, ...dialog }: Pick<DialogProps, "onClose"> & { name: string; initial: SeasonFormValues; onSave: (values: DuplicateSeasonValues) => Promise<void> }) {
  const [copyProducts, setCopyProducts] = useState(true);
  const [targets, setTargets] = useState(true);
  const copyTargets = copyProducts && targets;
  return <SeasonFormDialog {...dialog} title={`Duplicate ${name}`} description="The copy starts as upcoming. Orders and litres are not copied, and nothing changes in what sells now." submitLabel="Duplicate season" onSave={(values) => onSave({ ...values, copyProducts, copyTargets })}>
    <div>
      <Check checked={copyProducts} onChange={setCopyProducts}>Copy the berries, with their days moved along</Check>
      <Check checked={copyTargets} disabled={!copyProducts} onChange={setTargets}>Copy their targets</Check>
    </div>
  </SeasonFormDialog>;
}

export type HarvestStart = { assignmentId: string; expectedVersion: number };
const from = (harvest: SeasonAssignment) => formatStorefrontDate(harvest.startDate, "en", { day: "numeric", month: "long" });

/** Starting a season has three names, by where it starts from; the button, the dialog and the message all use the same one (#827). */
export function startCopy({ status }: SharedSeason) {
  if (status === "PAUSED") return { verb: "Resume", past: "resumed", not: "Keep paused" };
  return status === "COMPLETED" ? { verb: "Reopen", past: "reopened", not: "Keep completed" } : { verb: "Start", past: "started", not: "Not yet" };
}

/**
 * Starts a season together with the berries staff choose (#821), and names every gap first. Upcoming berries are ticked
 * when the season starts for the first time; resuming or reopening it changes no berry unless staff tick it. `season`
 * and `harvests` are the records the dialog opened with.
 */
export function StartSeasonDialog({ season, harvests, enforced, canPlanCapacity, today, onSave, onClose, onLoadLatest }: { season: SharedSeason; harvests: SeasonAssignment[]; enforced: boolean; canPlanCapacity: boolean; today: string; onSave: (starts: HarvestStart[], notReady: string[]) => Promise<void>; onClose: () => void; onLoadLatest: () => void }) {
  const running = harvests.filter((harvest) => !harvest.archivedAt && harvest.status !== "COMPLETED" && harvest.sale.state !== "ENDED");
  const [chosen, setChosen] = useState<string[]>(() => season.status === "UPCOMING" ? running.filter((harvest) => harvest.status === "UPCOMING").map(({ id }) => id) : []);
  const starts = running.filter((harvest) => harvest.status !== "ACTIVE" && chosen.includes(harvest.id));
  const sells = (harvest: SeasonAssignment) => harvest.status === "ACTIVE" || chosen.includes(harvest.id);
  const notReady = running.filter((harvest) => sells(harvest) && gapsAfterSeasonStart(harvest.sale).length > 0);
  const form = useDialogForm(() => ({}), () => onSave(starts.map((harvest) => ({ assignmentId: harvest.id, expectedVersion: harvest.version })), notReady.map(productName)));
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
export const newHarvest = (range: DateRange): HarvestValues => ({ startDate: range.startDate, endDate: range.endDate, status: "UPCOMING", target: "", notes: "" });
export const harvestValues = (harvest: Omit<SeasonAssignment, "product">): HarvestValues => ({ startDate: harvest.startDate, endDate: harvest.endDate, status: harvest.status, target: harvest.targetVolumeMl === null ? "" : litresText(harvest.targetVolumeMl), notes: harvest.notes ?? "" });
export const harvestPayload = ({ startDate, endDate, status, target, notes }: HarvestValues) => ({ startDate, endDate, status, targetVolumeMl: target.trim() ? parseLitres(target) : null, notes: notes.trim() || null });
const wrongTarget = (target: string): Errors => target.trim() && !parseLitres(target) ? { targetVolumeMl: "Write the litres, such as 900." } : {};
export const wrongHarvest = (values: HarvestValues): Errors => ({ ...wrongDays(HARVEST_DAYS, values), ...wrongTarget(values.target) });

const TARGET_HELP = "What you hope to sell. It limits nothing: the litres you plan for each day do.";

/** The dates and the target of one harvest. */
export function HarvestFields({ values, errors, seasonRange, onChange }: { values: HarvestValues; errors: Errors; seasonRange?: DateRange; onChange: (change: Partial<HarvestValues>) => void }) {
  return <>
    <div>
      <DayFields labels={HARVEST_DAYS} values={values} errors={errors} onChange={onChange} />
      {seasonRange && <p className="ui-field-hint">The season runs {seasonDates(seasonRange)}. For other days, change its dates first.</p>}
    </div>
    <AdminField label="Target, litres" optional help={TARGET_HELP} error={errors.targetVolumeMl}>{(control) => <input {...control} name="target" inputMode="decimal" autoComplete="off" value={values.target} onChange={(event) => onChange({ target: event.target.value })} />}</AdminField>
  </>;
}

export function HarvestDialog({ harvest, seasonRange, onSave, ...dialog }: DialogProps & { harvest: Omit<SeasonAssignment, "product">; seasonRange?: DateRange; onSave: (payload: ReturnType<typeof harvestPayload> & { reason?: string }) => Promise<void> }) {
  const [values, setValues] = useState(() => harvestValues(harvest));
  const [reason, setReason] = useState("");
  const pausing = values.status === "PAUSED" && harvest.status !== "PAUSED";
  const form = useDialogForm(() => ({ ...wrongHarvest(values), ...(pausing && reason.trim().length < 2 && { reason: "Write a short reason. It is kept in the audit log." }) }), () => onSave({ ...harvestPayload(values), ...(pausing && { reason: reason.trim() }) }));
  const set = (change: Partial<HarvestValues>) => { setValues((current) => ({ ...current, ...change })); form.typed(...Object.keys(change), ...("target" in change ? ["targetVolumeMl"] : [])); };
  return <FormDialog {...dialog} form={form} submitLabel="Save harvest">
    <HarvestFields values={values} errors={form.errors} seasonRange={seasonRange} onChange={set} />
    <AdminField label="State" error={form.errors.status}>{(control) => <AdminSelect {...control} value={values.status} onChange={(event) => set({ status: event.target.value as SeasonStatus })}>{(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] as const).map((status) => <option key={status} value={status}>{SEASON_STATUS_LABELS[status]}</option>)}</AdminSelect>}</AdminField>
    {pausing && <ReasonField value={reason} error={form.errors.reason} onChange={(value) => { setReason(value); form.typed("reason"); }} />}
    <NotesField value={values.notes} error={form.errors.notes} onChange={(notes) => set({ notes })} />
  </FormDialog>;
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

type ProductOption = Awaited<ReturnType<typeof listSeasonProductOptions>>[number];

/** The one thing to fix before this berry can join: wrong or taken days we already know of, else why the server refused it. */
function problemOf(product: ProductOption, values: HarvestValues, failure: FormFailure | undefined) {
  const { startDate, endDate } = values;
  const order = dayOrderError(HARVEST_DAYS, values);
  if (order) return order;
  const taken = startDate && startDate <= endDate && product.harvests.find((harvest) => harvest.startDate <= endDate && startDate <= harvest.endDate);
  if (taken) return `Overlaps ${taken.label}`;
  return failure && (Object.values(failure.fields).join(". ") || failure.message);
}

/** Adds several berries at once, each with its own days: all of them or none. After a refusal every choice stays, with the reason at the berry it is about. */
export function AddBerriesDialog({ season, enforced, onAdded, onClose }: { season: SharedSeason; enforced: boolean; onAdded: (names: string[]) => void; onClose: () => void }) {
  const options = useAdminListData<ProductOption[]>(`/api/admin/seasons/${encodeURIComponent(season.id)}/product-options`, "season-product-options", "The products");
  const [selected, setSelected] = useState<Record<string, HarvestValues>>({});
  const [startNow, setStartNow] = useState(false);
  const [failure, setFailure] = useState<FormFailure & { /** The one product the server refused. */ productId?: string } | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const products = options.data;
  const chosen = products?.filter(({ id }) => selected[id]) ?? [];
  const missing = (values: HarvestValues) => Object.values(wrongHarvest(values)).find(Boolean);
  const problem = (product: ProductOption) => problemOf(product, selected[product.id], failure?.productId === product.id ? failure : undefined) ?? (tried ? missing(selected[product.id]) : undefined);

  /** Undefined values take the berry out again. A refusal was about the old values, so it goes with them. */
  function change(id: string, values: HarvestValues | undefined) {
    setSelected((current) => values ? { ...current, [id]: values } : Object.fromEntries(Object.entries(current).filter(([other]) => other !== id)));
    if (failure?.productId === id) setFailure(null);
  }

  async function submit() {
    setTried(true);
    setFailure(null);
    if (!chosen.length || chosen.some((product) => problemOf(product, selected[product.id], undefined) || missing(selected[product.id]))) return showFirst();
    setBusy(true);
    try {
      await sendSeasonCommand(`/${season.id}/products`, "POST", { items: chosen.map(({ id }) => ({ productId: id, ...harvestPayload({ ...selected[id], status: startNow ? "ACTIVE" : "UPCOMING" }) })) });
      onAdded(chosen.map((product) => product.nameEn || product.nameFi));
    } catch (error) {
      const productId = error instanceof AdminRequestError ? (error.detail as { productId?: string } | null | undefined)?.productId : undefined;
      const known = chosen.some(({ id }) => id === productId) ? productId : undefined;
      setFailure({ ...toFormFailure(error), productId: known });
      setBusy(false);
      if (known) showFirst();
    }
  }

  const empty = products?.length === 0;
  return <AdminDialog title="Add berries" description={`The season runs ${seasonDates(season)}.`} busy={busy} cancelLabel={empty ? "Close" : undefined} onClose={onClose} onSubmit={() => void submit()}
    actions={empty || !products ? undefined : <AdminButton type="submit" kind="main" saving={busy} aria-disabled={!chosen.length || undefined}>{chosen.length > 1 ? `Add ${chosen.length} berries` : "Add berry"}</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title="Nothing was added." text={failure.productId ? "See the reason below, then try again." : failure.message} />}
    {options.failure && <AdminNote kind="blocking-error" title="The products did not load." text={formatAdminQueryError(options.failure, "The products did not load")} action={<AdminButton size="small" onClick={options.retry}>Try again</AdminButton>} />}
    {!products && !options.failure && <p role="status">Loading the products</p>}
    {empty && <p>Every product in use is already in this season.</p>}
    {products && products.length > 0 && <div className="ui-season-add">
      <div className="ui-season-add-head" aria-hidden="true"><span>Berry</span><span>First day</span><span>Last day</span><span>Target L</span></div>
      {products.map((product) => <BerryRow key={product.id} product={product} values={selected[product.id]} problem={selected[product.id] && problem(product)} disabled={busy} onChange={(values) => change(product.id, values)} season={season} />)}
    </div>}
    {products && products.length > 0 && season.status === "ACTIVE" && <Check checked={startNow} disabled={busy} onChange={setStartNow}>Start {chosen.length === 1 ? "it" : "them"} at once</Check>}
    {!enforced && !empty && <p className="ui-field-hint">{SALE_DATES_WARNING}</p>}
  </AdminDialog>;
}

function BerryRow({ product, values, problem, disabled, season, onChange }: { product: ProductOption; values: HarvestValues | undefined; problem: string | undefined; disabled: boolean; season: SharedSeason; onChange: (values: HarvestValues | undefined) => void }) {
  const name = product.nameEn || product.nameFi;
  const problemId = `season-add-${product.id}`;
  const badTarget = values && problem ? problem === wrongTarget(values.target).targetVolumeMl : false;
  const control = (wrong: boolean) => ({ className: "ui-control", disabled, "aria-invalid": wrong || undefined, "aria-describedby": wrong ? problemId : undefined });
  const day = control(Boolean(problem) && !badTarget);
  const set = (change: Partial<HarvestValues>) => values && onChange({ ...values, ...change });
  return <fieldset data-chosen={values ? true : undefined}>
    <legend className="sr-only">{name}</legend>
    <Check checked={Boolean(values)} disabled={disabled} onChange={(checked) => onChange(checked ? newHarvest(season) : undefined)}><AdminProductName color={product.color}>{name}</AdminProductName></Check>
    {values && <>
      <label><span>First day</span><input {...day} type="date" max="9999-12-31" value={values.startDate} onChange={(event) => set({ startDate: event.target.value })} /></label>
      <label><span>Last day</span><input {...day} type="date" min={values.startDate} max="9999-12-31" value={values.endDate} onChange={(event) => set({ endDate: event.target.value })} /></label>
      <label><span>Target, litres</span><input {...control(badTarget)} inputMode="decimal" autoComplete="off" value={values.target} onChange={(event) => set({ target: event.target.value })} /></label>
    </>}
    {problem && <p id={problemId} className="ui-field-error" role="alert"><TriangleAlert aria-hidden="true" />{problem}</p>}
  </fieldset>;
}

/** What a pause and a completion do, which depends on whether seasons control sales. */
export function HowSeasonsWorkDialog({ enforced, onClose }: { enforced: boolean; onClose: () => void }) {
  const facts: Array<[string, string]> = [
    ["1. Name and dates", "Customers see nothing yet."],
    ["2. Berries", "Each berry has its own harvest days inside the season."],
    ["3. Litres", "Plan them for each day in Availability. A day without litres cannot be ordered."],
    ["4. Start", enforced ? "Customers can order a berry when both the season and its harvest have started." : "Seasons do not control sales yet: a day with litres sells before the season starts too."],
    ["Pause", "Stops every new order on its days, also by phone. Orders you already have go on."],
    ["Complete", enforced ? "Stops new orders and new plans. All its orders must be finished first." : "Does not stop orders yet. All its orders must be finished first."],
    ...(enforced ? [] : [["Changing a harvest", "Can move the dates the berry sells on, and close days outside them."] as [string, string]]),
  ];
  return <AdminDialog title="How seasons work" onClose={onClose} onSubmit={onClose} cancelLabel={null} actions={<AdminButton type="submit" kind="main">Close</AdminButton>}>
    <dl className="ui-season-facts">{facts.map(([term, text]) => <div key={term}><dt>{term}</dt><dd>{text}</dd></div>)}</dl>
  </AdminDialog>;
}
