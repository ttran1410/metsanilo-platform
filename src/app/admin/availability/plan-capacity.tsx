"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronLeft, CircleAlert } from "lucide-react";
import type { PlanDateBlock } from "@/domain/availability-resolver";
import { formatStorefrontDate } from "@/lib/format";
import { orderLitres, type ProductLabel } from "../orders/list/order-presentation";
import { AdminBadge, AdminButton, AdminField, AdminIconButton, AdminProductName } from "../ui/admin-controls";
import { AdminHeaderBack } from "../ui/admin-header-actions";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { InfoNote } from "./day-dialogs";
import { parseLitres, saleDates, shortRange, type AvailabilityData } from "./day-model";
import { groupBlockedDates, planDays, remainingHarvest, WEEKDAYS } from "./plan-dates";
import { applyPlans, outcomeOf, planLimitError, planRequest, previewPlan, type PlanPreview, type PlanRequest } from "./requests";
import "../orders/form/order-form.css";

type Draft = { berries: string[]; from: string; to: string; weekdays: number[]; litres: string };
type Entry = PlanPreview["entries"][number];
type Checked = { key: string; reviewed: PlanPreview[] };
export type PlanCapacityProps = { data: AvailabilityData; berries: ProductLabel[]; initial: Pick<Draft, "berries" | "from" | "to" | "litres">; phone: boolean; onClose: () => void; /** `days` counts each berry's days. */ onApplied: (days: number, planned: { productIds: string[]; from: string; to: string }) => void; /** The days may have changed: load them again. */ onChanged: () => void };

const BLOCKS: Record<PlanDateBlock, string> = {
  NO_ASSIGNMENT: "no harvest covers it", OUTSIDE_WINDOW: "outside the harvest", AMBIGUOUS_ASSIGNMENT: "more than one harvest covers it",
  MISSING_PARENT: "the harvest is in no season", ARCHIVED: "the harvest is archived", COMPLETED: "the harvest is completed",
};
const weekday = (day: number, style: "short" | "long") => formatStorefrontDate(`2024-01-0${day || 7}`, "en", { weekday: style });
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const berriesCount = (count: number) => count === 1 ? "1 berry" : `${count} berries`;
const isLow = (entry: Entry) => !entry.canApply && !entry.block;
/** The plan offers litres that orders outside the harvest already hold (#703). */
const oversells = ({ legacyReservation, nextCapacityMl }: Entry) => Boolean(legacyReservation && nextCapacityMl > legacyReservation.remainingMl);

/** The same choices in another order are no change. */
const textOf = ({ berries, weekdays, ...rest }: Draft) => JSON.stringify([berries.toSorted(), weekdays.toSorted(), rest.from, rest.to, rest.litres]);

/** The form, the check with the server and saving. Every change of the form makes the check out of date. */
function usePlan({ data, berries, initial, phone, onApplied, onChanged }: PlanCapacityProps) {
  const { today } = data;
  const [start] = useState<Draft>({ ...initial, weekdays: WEEKDAYS });
  const [draft, setDraft] = useState(start);
  /** Days that keep another capacity than the plan's, and days left out of it, as `berry/date`. */
  const [own, setOwn] = useState<Record<string, number>>({});
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [asked, setAsked] = useState(false);
  const [tried, setTried] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [applying, setApplying] = useState(false);
  const [notApplied, setNotApplied] = useState<"stale" | "unknown" | null>(null);

  const name = (id: string) => berries.find((berry) => berry.id === id)?.nameEn ?? "This berry";
  // "Mon 28" is one day only while the plan is shorter than a month.
  const long = planDays(draft.from, draft.to, WEEKDAYS).length > 28;
  const dayName = (date: string) => formatStorefrontDate(date, "en", { weekday: "short", day: "numeric", ...(long && { month: "short" }) }).replace(",", "");
  const days = planDays(draft.from, draft.to, draft.weekdays);
  const capacityMl = parseLitres(draft.litres);
  const outside = days.length === 0 ? null : data.products.filter(({ id }) => draft.berries.includes(id)).flatMap((product) => {
    const dates = saleDates(product, data);
    return dates && (days[0] < dates.startDate || days[days.length - 1] > dates.endDate) ? [`${name(product.id)} is sold ${shortRange(dates.startDate, dates.endDate)}. Choose days inside these dates.`] : [];
  })[0];
  const errors = {
    berries: draft.berries.length === 0 ? "Choose a berry." : undefined,
    from: !draft.from ? "Choose the first day." : draft.from < today ? "Past days cannot be changed." : undefined,
    to: !draft.to ? "Choose the last day." : draft.to < draft.from ? "The last day is before the first." : undefined,
    weekdays: draft.weekdays.length === 0 ? "Choose a day." : draft.from && draft.to >= draft.from && days.length === 0 ? "None of these days is between the dates." : undefined,
    litres: capacityMl === null ? "Write the litres, for example 120." : undefined,
  };
  const wrong = Object.values(errors).some(Boolean);
  const tooMuch = wrong ? null : planLimitError(draft.berries.length, days.length) ?? outside ?? null;

  const plans: PlanRequest[] = wrong || tooMuch || capacityMl === null ? [] : draft.berries.flatMap((id) => {
    const dates = days.filter((date) => !leftOut.includes(`${id}/${date}`));
    return dates.length ? [planRequest(id, dates, capacityMl, dates.flatMap((date) => own[`${id}/${date}`] === undefined ? [] : [{ date, capacityMl: own[`${id}/${date}`] }]))] : [];
  });
  const key = plans.length ? JSON.stringify(plans) : null;
  const refusal = tooMuch ?? (!wrong && !key ? "No day is left to plan. Choose other days." : null);
  // A phone checks while the form is filled in; a computer when asked.
  const wanted = phone || asked ? key : null;
  useEffect(() => {
    if (wanted === null) return;
    let outdated = false;
    const timer = window.setTimeout(async () => {
      try {
        const reviewed = await Promise.all((JSON.parse(wanted) as PlanRequest[]).map(previewPlan));
        if (!outdated) { setChecked({ key: wanted, reviewed }); setFailed(null); }
      } catch (error) {
        if (outdated) return;
        setFailed({ key: wanted, text: outcomeOf(error) === "refused" ? `${(error as Error).message}.` : "The plan could not be checked. Nothing was changed. Try again." });
        setAsked(false);
      }
    }, phone ? 400 : 0);
    return () => { outdated = true; window.clearTimeout(timer); };
  }, [wanted, phone, attempt]);

  const current = checked !== null && checked.key === key;
  const reviewed = checked?.reviewed ?? [];
  const entries = reviewed.flatMap((preview) => preview.entries.map((entry) => ({ ...entry, productId: preview.productId, berry: name(preview.productId) })));
  const low = entries.filter(isLow);
  const blocked = entries.filter(({ block }) => block);
  const checkAgain = () => { setNotApplied(null); setChecked(null); setFailed(null); setAsked(true); setAttempt((count) => count + 1); };

  async function apply() {
    if (!current || low.length || blocked.length || applying) return;
    setApplying(true);
    try {
      await applyPlans(plans, reviewed);
      onApplied(entries.length, { productIds: plans.map(({ productId }) => productId), from: days[0], to: days[days.length - 1] });
    } catch (error) {
      setApplying(false);
      const outcome = outcomeOf(error);
      if (outcome === "refused") { setFailed({ key: checked.key, text: `${(error as Error).message}. No day was changed.` }); setChecked(null); setAsked(false); return; }
      setNotApplied(outcome);
      onChanged();
    }
  }

  return {
    unsaved: textOf(draft) !== textOf(start) || leftOut.length > 0 || Object.keys(own).length > 0,
    draft, days, plans, name, dayName, tried, errors, refusal, reviewed, entries, low, blocked, applying, notApplied, current, capacityMl, checkAgain, apply,
    checking: wanted !== null && !current && failed?.key !== wanted,
    failure: failed !== null && failed.key === key ? failed.text : null,
    change: (change: Partial<Draft>) => { setDraft((old) => ({ ...old, ...change })); setOwn({}); setLeftOut([]); setAsked(false); },
    ask: () => { setTried(true); setFailed(null); if (key) setAsked(true); },
    back: () => { setAsked(false); setChecked(null); },
    keepReserved: () => setOwn((old) => ({ ...old, ...Object.fromEntries(low.map((entry) => [`${entry.productId}/${entry.date}`, entry.reservedMl])) })),
    leaveOut: () => setLeftOut((old) => [...old, ...blocked.map((entry) => `${entry.productId}/${entry.date}`)]),
  };
}
type Plan = ReturnType<typeof usePlan>;

function PlanFields({ plan, data, berries, phone }: Pick<PlanCapacityProps, "data" | "berries" | "phone"> & { plan: Plan }) {
  const { draft, change } = plan;
  const shown: Partial<Plan["errors"]> = plan.tried ? plan.errors : {};
  const toggle = <Item,>(items: Item[], item: Item) => items.includes(item) ? items.filter((other) => other !== item) : [...items, item];
  const harvest = draft.berries.length === 1 ? data.products.find(({ id }) => id === draft.berries[0])?.seasons.find((season) => !season.archivedAt && season.startDate <= draft.from && draft.from <= season.endDate) : undefined;
  const rest = harvest && remainingHarvest(harvest, data.today);
  const litres = <AdminField label="Litres a day" error={shown.litres}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={draft.litres} onChange={(event) => change({ litres: event.target.value })} />}</AdminField>;
  return <>
    <fieldset className="ui-plan-group"><legend>Berries</legend>
      <div className="ui-choices ui-choices-berries">{berries.map((berry) => <label className="ui-choice ui-plan-berry" key={berry.id}><input type="checkbox" checked={draft.berries.includes(berry.id)} onChange={() => change({ berries: toggle(draft.berries, berry.id) })} /><AdminProductName color={berry.color}>{berry.nameEn}</AdminProductName></label>)}</div>
      <FieldError text={shown.berries} />
    </fieldset>
    <div className="ui-plan-dates">
      <AdminField label="From" error={shown.from}>{(control) => <input {...control} type="date" min={data.today} max="9999-12-31" value={draft.from} onChange={(event) => change({ from: event.target.value })} />}</AdminField>
      <AdminField label="To" error={shown.to}>{(control) => <input {...control} type="date" min={draft.from || data.today} max="9999-12-31" value={draft.to} onChange={(event) => change({ to: event.target.value })} />}</AdminField>
      {!phone && litres}
    </div>
    {rest && (rest.startDate !== draft.from || rest.endDate !== draft.to) && <AdminButton kind="quiet" size="small" className="ui-plan-harvest" onClick={() => change({ from: rest.startDate, to: rest.endDate })}>Whole harvest, {shortRange(rest.startDate, rest.endDate)}</AdminButton>}
    <fieldset className="ui-plan-group"><legend>Days</legend>
      <div className="ui-plan-days">{WEEKDAYS.map((day) => <button type="button" key={day} aria-label={weekday(day, "long")} aria-pressed={draft.weekdays.includes(day)} onClick={() => change({ weekdays: toggle(draft.weekdays, day) })}>{phone ? weekday(day, "short").slice(0, 2) : <>{draft.weekdays.includes(day) && <Check aria-hidden="true" />}{weekday(day, "short")}</>}</button>)}</div>
      <FieldError text={shown.weekdays} />
    </fieldset>
    {phone && litres}
  </>;
}
const FieldError = ({ text }: { text?: string }) => text ? <p className="ui-field-error" role="alert"><CircleAlert aria-hidden="true" />{text}</p> : null;

/** What stops the plan, or what to know before it is applied. */
function PlanNotes({ plan, today, fix }: { plan: Plan; today: string; /** On a phone the way out is in the note; on a computer it is the main button. */ fix?: ReactNode }) {
  const { low, blocked, entries, capacityMl, dayName, reviewed, name } = plan;
  const changed = entries.filter((entry) => entry.currentCapacityMl !== entry.nextCapacityMl);
  const replaced = changed.filter((entry) => entry.currentCapacityMl !== null).length;
  const oversold = entries.filter(oversells);
  const waiting = reviewed.flatMap(({ productId, assignments }) => assignments.filter(({ effectiveStatus }) => effectiveStatus === "PAUSED" || effectiveStatus === "UPCOMING").map(({ effectiveStatus }) => `${name(productId)}: the harvest is ${effectiveStatus === "PAUSED" ? "paused" : "not started"}, so customers cannot order yet.`));
  if (blocked.length) {
    const ranges = reviewed.flatMap((preview) => groupBlockedDates(preview.entries).map((range) => `${name(preview.productId)} ${shortRange(range.startDate, range.endDate)}: ${BLOCKS[range.block]}`));
    return <AdminNote kind="blocking-error" title={`${plural(blocked.length, "day")} cannot be planned.`} text={`${ranges.slice(0, 4).join(". ")}${ranges.length > 4 ? `, and ${ranges.length - 4} more` : ""}.`} action={fix} />;
  }
  if (low.length) {
    const [first] = low;
    const reserved = orderLitres(first.reservedMl);
    if (low.length > 1) return <AdminNote kind="blocking-error" title={`${low.length} days cannot be saved.`} text={`They already have more reserved than ${orderLitres(capacityMl ?? 0)}.`} action={fix} />;
    return fix
      ? <AdminNote kind="blocking-error" title={`${first.date === today ? "Today" : dayName(first.date)} already has ${reserved} reserved.`} text={`Choose ${reserved} or more, or ${first.date === today ? "start from tomorrow" : "start later"}.`} action={fix} />
      : <AdminNote kind="blocking-error" title="1 day cannot be saved." text={`${first.berry} on ${dayName(first.date)} already has ${reserved} reserved, so ${orderLitres(capacityMl ?? 0)} is too low.`} />;
  }
  return <>
    {fix ? <InfoNote text={changed.length ? `${plural(changed.length, "day")} ${changed.length === 1 ? "changes" : "change"}. Reservations stay.` : "Nothing changes: these days already have these litres."} /> : replaced > 0 && <AdminNote kind="blocking-warning" title={`${plural(replaced, "day")} already ${replaced === 1 ? "has" : "have"} a plan.`} text={`${replaced === 1 ? "Its" : "Their"} litres are replaced. Reservations stay, and closed days stay closed.`} />}
    {oversold.length > 0 && <AdminNote kind="blocking-warning" title={`${plural(oversold.length, "day")} may sell the same berries twice.`} text={`Orders outside the harvest hold litres too. ${oversold[0].berry} on ${dayName(oversold[0].date)}: plan at most ${orderLitres(oversold[0].legacyReservation!.remainingMl)}${oversold.length > 1 ? ". The table shows the others" : ""}.`} />}
    {[...new Set(waiting)].map((text) => <InfoNote key={text} text={text} />)}
  </>;
}

type PlanRow = { key: string; dates: string[]; text: string; bad?: boolean };
/** Days that need a look have a row of their own; the others share one for each change. */
function planRows({ entries }: PlanPreview, capacityMl: number): PlanRow[] {
  const rows = new Map<string, PlanRow>();
  for (const entry of entries) {
    const { date, currentCapacityMl: from, nextCapacityMl: to, legacyReservation } = entry;
    const text = entry.block ? BLOCKS[entry.block] : isLow(entry) ? `${orderLitres(entry.reservedMl)} reserved`
      : `${from === null ? `New, ${orderLitres(to)}` : from === to ? `Stays ${orderLitres(to)}` : `${orderLitres(from)} to ${orderLitres(to)}`}${legacyReservation ? `. ${orderLitres(legacyReservation.reservedMl)} reserved outside the harvest, plan at most ${orderLitres(legacyReservation.remainingMl)}` : ""}`;
    const key = isLow(entry) || to !== capacityMl ? date : text;
    const row = rows.get(key);
    if (row) row.dates.push(date); else rows.set(key, { key, dates: [date], text, bad: !entry.canApply });
  }
  return [...rows.values()].sort((a, b) => Number(b.bad ?? false) - Number(a.bad ?? false));
}

function PlanTable({ plan, berries }: { plan: Plan; berries: ProductLabel[] }) {
  return <div className="ui-plan-table"><table className="ui-list-table">
    <thead><tr><th scope="col">Berry</th><th scope="col">Days</th><th scope="col">What happens</th></tr></thead>
    <tbody>{plan.reviewed.flatMap((preview) => planRows(preview, plan.capacityMl ?? 0).map((row, index) => <tr key={`${preview.productId}/${row.key}`}>
      <td><AdminProductName color={berries.find(({ id }) => id === preview.productId)?.color ?? null}>{plan.name(preview.productId)}</AdminProductName></td>
      <td title={row.dates.map(plan.dayName).join(", ")}>{row.dates.length === 1 ? plan.dayName(row.dates[0]) : `${row.dates.length} ${index > 0 ? "other " : ""}days`}</td>
      <td>{row.bad ? <AdminBadge tone="blocked" icon={<CircleAlert aria-hidden="true" />}>{row.text}</AdminBadge> : row.text}</td>
    </tr>))}</tbody>
  </table></div>;
}

/** Litres for many days at once. It shows what will change first, and saves every day or none (ADR-0005). */
export function PlanCapacity(props: PlanCapacityProps) {
  const { berries, phone, onClose } = props;
  const plan = usePlan(props);
  const { low, blocked, applying, checking, current, unsaved } = plan;
  const stopped = low.length > 0 || blocked.length > 0;

  if (plan.notApplied) return <AdminDialog key="refused" title={plan.notApplied === "stale" ? "The plan was not applied" : "The plan may have been applied"} cancelLabel={null} unsaved={unsaved} onClose={onClose} onSubmit={plan.checkAgain}
    actions={(close) => <div className="ui-avail-actions"><AdminButton kind="quiet" onClick={close}>Close</AdminButton><AdminButton type="submit" kind="main">Check again</AdminButton></div>}>
    {plan.notApplied === "stale"
      ? <AdminNote kind="blocking-error" title="Someone changed one of these days after you checked the plan." text="No day was changed. Check the plan again with the newest numbers." />
      : <AdminNote kind="blocking-error" title="No answer came from the server." text="Check again: the plan then shows what the days have now." />}
  </AdminDialog>;

  const problem = plan.refusal ?? plan.failure;
  const [first] = low;
  const fixLabel = blocked.length ? `Leave out ${blocked.length === 1 ? "this day" : `these ${blocked.length} days`}` : first && (low.length === 1 ? `Use ${orderLitres(first.reservedMl)} ${phone && first.date === props.data.today ? "today" : `on ${plan.dayName(first.date)}`}` : `Keep the reserved litres on ${low.length} days`);
  const fix = blocked.length ? plan.leaveOut : plan.keepReserved;

  if (phone) {
    const count = plan.entries.length;
    return <main className="ui-entry ui-plan">
      <AdminHeaderBack><AdminIconButton kind="quiet" label="Back to availability" icon={<ChevronLeft aria-hidden="true" />} onClick={onClose} /></AdminHeaderBack>
      <form noValidate aria-label="Plan many days" onSubmit={(event) => { event.preventDefault(); if (current) void plan.apply(); else plan.ask(); }}>
        <div className="ui-entry-step">
          <PlanFields plan={plan} {...props} />
          {problem ? <AdminNote kind="blocking-error" text={problem} action={plan.failure && <AdminButton size="small" onClick={plan.checkAgain}>Try again</AdminButton>} />
            : current ? <PlanNotes plan={plan} today={props.data.today} fix={<AdminButton size="small" onClick={fix}>{fixLabel}</AdminButton>} /> : checking && <InfoNote text="Checking these days…" />}
        </div>
        <div className="ui-entry-bar"><AdminButton type="submit" kind="main" saving={applying} disabled={checking || (current && stopped)}>{current ? `Apply to ${plural(count, "day")}` : "Apply plan"}</AdminButton></div>
      </form>
    </main>;
  }

  // The last check stays in view while one of its days gets its own litres.
  if (plan.reviewed.length === 0 || problem) return <AdminDialog key="form" title="Plan capacity" description="Set the litres you can sell each day." unsaved={unsaved} onClose={onClose} onSubmit={plan.ask}
    actions={<AdminButton type="submit" kind="main" disabled={checking}>{checking ? "Checking…" : "See what changes"}</AdminButton>}>
    <div className="ui-plan"><PlanFields plan={plan} {...props} />{problem && (plan.tried || plan.failure) && <AdminNote kind="blocking-error" text={problem} />}</div>
  </AdminDialog>;

  const days = new Set(plan.entries.map(({ date }) => date)).size;
  const sameLitres = plan.plans.every(({ capacityOverrides }) => !capacityOverrides);
  return <AdminDialog key="check" title="Check the plan" description={`${plural(days, "day")} for ${berriesCount(plan.reviewed.length)}${sameLitres ? `, ${orderLitres(plan.capacityMl ?? 0)} a day` : ""}`} busy={applying} cancelLabel={null} unsaved={unsaved} onClose={onClose} onSubmit={() => void plan.apply()}
    actions={<div className="ui-avail-actions">
      <AdminButton kind="quiet" disabled={applying} onClick={plan.back}>Change the plan</AdminButton>
      {stopped ? <><AdminButton disabled>Apply plan</AdminButton><AdminButton kind="main" disabled={checking} onClick={fix}>{fixLabel}</AdminButton></> : <AdminButton type="submit" kind="main" saving={applying} disabled={checking}>Apply plan</AdminButton>}
    </div>}>
    <div className="ui-plan"><PlanNotes plan={plan} today={props.data.today} /><PlanTable plan={plan} berries={berries} /></div>
  </AdminDialog>;
}
