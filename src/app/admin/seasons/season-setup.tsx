"use client";

import { useState } from "react";
import { CircleCheck, TriangleAlert } from "lucide-react";
import type { SaleGap } from "@/domain/harvest-sale-state";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { harvestDayMover, isSupportedCalendarDate } from "@/lib/calendar-date";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { adminRequest, AdminRequestError } from "../shared/admin-response";
import { useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminField, AdminProductName, AdminRadioCards } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { count, litresPayload, litresPlan, litresSummary, tooManyLitres, weekdaysText } from "./harvest-litres";
import { BerryRow, DaysField, harvestPayload, harvestValues, missingForBerry, newHarvest, NotesField, optionName, refusedDays, showFirst, wrongDays, type NewHarvest, type ProductOption } from "./season-dialogs";
import { gapReasons, harvestDates, harvestLimits, litres, loadedOf, names, nextYear, productName, sendSeasonCommand, seasonDates, toFormFailure, withFittingDays, type DateRange, type FormFailure, type Loaded, type SeasonDetail, type SharedSeason } from "./season-model";
import { harvestState, StateBadge } from "./season-parts";

/** A new season in three steps, from its name to on sale (#830). Offered only while seasons control sales. */

const STEPS = ["Name and days", "Berries", "Check"] as const;
type Mode = "copy" | "empty";
type SeasonValues = DateRange & { nameFi: string; nameEn: string; notes: string };
/** What the server saved: the season and each berry's harvest, with the versions Start selling needs. */
type Saved = SharedSeason & { assignments: Array<Loaded & { id: string; productId: string; version: number; updatedAt?: string }> };

const EMPTY: SeasonValues = { nameFi: "", nameEn: "", startDate: "", endDate: "", notes: "" };
/** Every year in a name one later: "Kesä 2026" becomes "Kesä 2027", and "Talvi 2026–27" becomes "Talvi 2027–28" (#1290). A name without a year stays. */
const nextYearName = (name: string) => name.replace(/\b((?:19|20)\d{2})(?:([–/-])(\d{2}))?\b/g, (_text, year: string, dash = "", short = "") => {
  const next = Number(year) + 1;
  // Two digits that are not the year after, such as a month, stay.
  return `${next}${dash}${short && Number(short) === next % 100 ? String((next + 1) % 100).padStart(2, "0") : short}`;
});
const copyOf = (source: SharedSeason): SeasonValues => ({ nameFi: nextYearName(source.nameFi), nameEn: nextYearName(source.nameEn), startDate: nextYear(source.startDate), endDate: nextYear(source.endDate), notes: source.notes ?? "" });
const dayCount = ({ startDate, endDate }: DateRange) => count(Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1);

/** The same rule as the season page (#820): a berry sells once it has litres and nothing of its own stops it. Staff orders only is a choice. */
function saleCheck(product: ProductOption, hasLitres: boolean) {
  const gaps: SaleGap[] = [...(hasLitres ? [] : ["NO_CAPACITY" as const]), ...product.saleGaps];
  const stopping = gaps.filter((gap) => gap !== "STAFF_ONLY");
  if (stopping.length) return { sells: false, state: { tone: "needs" as const, label: "Not on sale yet", Icon: TriangleAlert }, reason: gapReasons(stopping) };
  if (gaps.length) return { sells: false, state: harvestState({ state: "STAFF_ONLY", missing: gaps }), reason: gapReasons(gaps) };
  return { sells: true, state: { tone: "good" as const, label: "Will be on sale", Icon: CircleCheck }, reason: "" };
}

/**
 * `source` is the season a copy starts from: the one staff chose to copy, or the latest that is not archived. A copy
 * brings its berries with their days, targets and notes, never orders or litres. `berryId` arrives ticked.
 */
export function SeasonSetupDialog({ source, startsWith, berryId, canPlanLitres, today, onDone, onClose }: {
  source: SharedSeason | null; startsWith: Mode; berryId?: string; canPlanLitres: boolean; today: string;
  /** The season was saved: open it. `message` is for the toast; null when staff closed the dialog after starting failed. */
  onDone: (seasonId: string, message: string | null) => void; onClose: () => void;
}) {
  // Made once, so the same request again returns the season it saved.
  const [id] = useState(() => crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<Mode>(source ? startsWith : "empty");
  const [values, setValues] = useState<SeasonValues>(() => source && mode === "copy" ? copyOf(source) : EMPTY);
  /** Each ticked berry with the days staff chose or a copy brought; null until the berries have loaded. */
  const [selected, setSelected] = useState<Record<string, NewHarvest> | null>(null);
  const [openId, setOpenId] = useState("");
  const [tried, setTried] = useState([false, false]);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<FormFailure & { title: string; /** The one berry the server refused. */ productId?: string } | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [startFailure, setStartFailure] = useState("");
  /** Stays on after success, because the dialog then closes and must not save twice. */
  const [saving, setSaving] = useState<"later" | "start" | null>(null);

  const validDays = isSupportedCalendarDate(values.startDate) && isSupportedCalendarDate(values.endDate) && values.startDate <= values.endDate;
  const options = useAdminListData<ProductOption[]>(step > 0 && validDays ? `/api/admin/seasons/product-options?${new URLSearchParams({ startDate: values.startDate, endDate: values.endDate })}` : null, "season-setup-options", "The berries");
  const copied = useAdminListData<SeasonDetail>(mode === "copy" && source ? `/api/admin/seasons/${encodeURIComponent(source.id)}` : null, "season-setup-source", "The season to copy");
  const products = options.data;
  const sourceDetail = mode === "copy" ? copied.data : undefined;
  const loaded = products && (mode === "empty" || sourceDetail);
  const failed = options.failure ?? (mode === "copy" ? copied.failure : undefined);

  const season = { ...values, nameEn: values.nameEn.trim() || "The season" };
  const limitsOf = (product: ProductOption) => harvestLimits({ season, berry: optionName(product), others: product.harvests });
  // Days that no longer fit, after a copy or new season days, move into the season. Their own stay, so Back loses nothing.
  const shown = (product: ProductOption) => selected?.[product.id] && withFittingDays(selected[product.id], limitsOf(product));
  const movedNote = (product: ProductOption) => {
    const [own, fitted] = [selected?.[product.id], shown(product)];
    return own?.startDate && fitted && (own.startDate !== fitted.startDate || own.endDate !== fitted.endDate) ? "Its days were moved to fit the season." : undefined;
  };
  const chosen = products?.filter(({ id: productId }) => selected?.[productId]) ?? [];
  const planOf = (product: ProductOption) => canPlanLitres && selected?.[product.id] ? litresPlan(shown(product)!, today) : null;
  const hasLitres = (product: ProductOption) => (planOf(product)?.dates.length ?? 0) > 0;
  const { maxPlans } = AVAILABILITY_PLAN_LIMITS;
  const tooMany = chosen.length > maxPlans ? `Only ${maxPlans} berries can be set up at once. Leave out ${chosen.length - maxPlans}, and add them on the season page afterwards.` : tooManyLitres(chosen.map(planOf));
  const problem = (product: ProductOption, refusal = failure) => refusedDays(shown(product)!, limitsOf(product), refusal?.productId === product.id ? refusal : undefined)
    ?? (tried[1] ? missingForBerry(shown(product)!, limitsOf(product), canPlanLitres, today) : undefined);
  // A copied berry whose product is archived since cannot come along.
  const leftOut = products && sourceDetail ? sourceDetail.assignments.filter((harvest) => !harvest.archivedAt && !products.some((product) => product.id === harvest.productId)).map(productName) : [];

  // The first choice, once the berries are known. Rendering sets it, so it never shows the list without it.
  if (step > 0 && selected === null && loaded) {
    const first: Record<string, NewHarvest> = {};
    if (sourceDetail) {
      const move = harvestDayMover(sourceDetail.season.startDate, values.startDate);
      for (const harvest of sourceDetail.assignments) {
        if (harvest.archivedAt || !products.some((product) => product.id === harvest.productId)) continue;
        const { target, notes } = harvestValues(harvest);
        first[harvest.productId] = { ...newHarvest({ startDate: move(harvest.startDate), endDate: move(harvest.endDate) }), target, notes };
      }
    }
    if (berryId && products.some((product) => product.id === berryId) && !first[berryId]) first[berryId] = newHarvest(null);
    setSelected(first);
  }

  function change(update: () => void) {
    update();
    setTouched(true);
    setFailure(null);
  }
  const set = (patch: Partial<SeasonValues>) => change(() => setValues((current) => ({ ...current, ...patch })));
  const choose = (next: Mode) => change(() => {
    setMode(next);
    setValues(next === "copy" && source ? copyOf(source) : EMPTY);
    setSelected(null);
  });
  const pick = (productId: string, berry: NewHarvest | undefined) => change(() => setSelected((current) => {
    const rest = Object.fromEntries(Object.entries(current ?? {}).filter(([other]) => other !== productId));
    return berry ? { ...rest, [productId]: berry } : rest;
  }));

  const wrongSeason = () => ({
    ...(values.nameFi.trim().length < 2 && { nameFi: "Write the name in Finnish." }), ...(values.nameEn.trim().length < 2 && { nameEn: "Write the name in English." }),
    ...wrongDays(values),
  });
  const seasonErrors: Record<string, string | undefined> = { ...(failure && !failure.productId && failure.fields), ...(tried[0] && wrongSeason()) };

  function next() {
    setFailure(null);
    if (step === 0) {
      setTried([true, tried[1]]);
      if (Object.values(wrongSeason()).some(Boolean)) return showFirst();
      return setStep(1);
    }
    setTried([tried[0], true]);
    // Without the refusal just cleared, so one press is enough once staff saw it.
    if (!loaded || tooMany || chosen.some((product) => problem(product, null) ?? missingForBerry(shown(product)!, limitsOf(product), canPlanLitres, today))) return showFirst();
    setStep(2);
  }

  // As on the season page, also the berries without litres, so they sell once they get some (#1286). A harvest that is over does not start.
  const starting = chosen.filter((product) => shown(product)!.endDate >= today);
  const selling = chosen.filter((product) => saleCheck(product, hasLitres(product)).sells).map(optionName);
  const canStart = chosen.some(hasLitres);

  async function save(start: boolean) {
    if (saving) return;
    setSaving(start ? "start" : "later");
    setFailure(null);
    setStartFailure("");
    let made = saved;
    if (!made) {
      try {
        made = await sendSeasonCommand<Saved>("", "POST", {
          id, nameFi: values.nameFi.trim(), nameEn: values.nameEn.trim(), startDate: values.startDate, endDate: values.endDate, notes: values.notes.trim() || null,
          ...(mode === "copy" && source && { sourceSeasonId: source.id }),
          products: chosen.map((product) => {
            const { startDate, endDate, targetVolumeMl, notes } = harvestPayload(shown(product)!);
            return { productId: product.id, startDate, endDate, targetVolumeMl, notes, ...litresPayload(planOf(product)) };
          }),
        });
        setSaved(made);
      } catch (error) {
        const productId = error instanceof AdminRequestError ? (error.detail as { productId?: string } | null | undefined)?.productId : undefined;
        const known = chosen.some((product) => product.id === productId) ? productId : undefined;
        // Without an answer the season may be saved; the same ID makes trying again safe.
        const unknown = !(error instanceof AdminRequestError) || error.status >= 500;
        const reference = error instanceof AdminRequestError && error.correlationId ? ` (Reference: ${error.correlationId})` : "";
        const refused = {
          ...toFormFailure(error), productId: known,
          title: unknown ? "It is not known if this was saved." : error.code === "IDEMPOTENCY_CONFLICT" ? "A season from this form is already saved." : "Nothing was saved.",
          ...(unknown && { message: `The shop did not answer. Trying again is safe.${reference}` }),
        };
        setFailure(refused);
        setSaving(null);
        // The reason goes to the step with its field. Someone may have taken the refused berry's days since step 2.
        if (known) { setStep(1); showFirst(); options.retry(); } else if (Object.keys(refused.fields).some((field) => field in EMPTY)) { setStep(0); showFirst(); }
        return;
      }
    }
    const name = made.nameEn;
    if (!start) return onDone(made.id, `${name} saved for later. Customers see nothing yet.`);
    const starts = made.assignments.filter((harvest) => starting.some((product) => product.id === harvest.productId)).map((harvest) => ({ assignmentId: harvest.id, ...loadedOf(harvest) }));
    try {
      await sendSeasonCommand(`/${encodeURIComponent(made.id)}`, "PATCH", { action: "status", status: "ACTIVE", ...loadedOf(made), harvests: starts });
    } catch (error) {
      // A start whose answer was lost: trying again finds the versions moved on, and the season already on sale.
      const latest = error instanceof AdminRequestError && error.code === "STALE_VERSION" ? await adminRequest<SeasonDetail>(`/api/admin/seasons/${encodeURIComponent(made.id)}`).catch(() => null) : null;
      if (latest?.season.status !== "ACTIVE") {
        setStartFailure(toFormFailure(error, "this season").message);
        setSaving(null);
        return;
      }
    }
    const waiting = starting.map(optionName).filter((berry) => !selling.includes(berry));
    onDone(made.id, `${name} started${waiting.length > 0 ? `. Cannot be ordered yet: ${waiting.join(", ")}.` : ""}`);
  }

  const busy = saving !== null;
  const titles = ["New season", "Which berries do you sell?", "Check and start"];
  const description = step === 0 ? undefined : `${values.nameEn.trim()}${step === 2 ? ` / ${values.nameFi.trim()}` : ""}, ${seasonDates(values)}`;
  const main = step < 2 ? (step === 0 ? "Next: berries" : "Next: check") : canStart ? "Start selling" : "Save for later";
  const back = () => { setFailure(null); setStep(step - 1); };

  return <AdminDialog title={titles[step]} description={description} step={step} busy={busy} unsaved={touched && !saved} cancelLabel={step === 0 || saved ? (saved ? "Close" : undefined) : null}
    onClose={() => saved ? onDone(saved.id, null) : onClose()} onSubmit={() => step < 2 ? next() : void save(canStart)}
    actions={<>
      {step > 0 && !saved && <AdminButton kind="quiet" className="ui-season-setup-back" disabled={busy} onClick={back}>Back</AdminButton>}
      {step === 2 && canStart && !saved && <AdminButton kind="second" saving={saving === "later"} disabled={saving === "start"} onClick={() => void save(false)}>Save for later</AdminButton>}
      <AdminButton type="submit" kind="main" saving={step === 2 ? saving === (canStart ? "start" : "later") : false}>{main}</AdminButton>
    </>}>
    <ol className="ui-season-setup-steps" aria-label="Steps">{STEPS.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined} data-done={index < step || undefined}>{index + 1}. {label}</li>)}</ol>
    <p className="sr-only" role="status">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p>
    {failure && step < 2 && <AdminNote kind="blocking-error" title={failure.title} text={failure.productId ? "See the reason below, then try again." : failure.message} />}

    {step === 0 && <div className="ui-season-form">
      {source && <AdminRadioCards label="Start from" value={mode} onChange={choose} options={[
        { value: "copy", label: `Copy ${source.nameEn}`, text: "Same berries and days, one year later" },
        { value: "empty", label: "Start empty", text: "Choose everything yourself" },
      ]} />}
      <div className="ui-season-pair">
        <AdminField label="Name in Finnish" error={seasonErrors.nameFi}>{(control) => <input {...control} name="nameFi" autoComplete="off" lang="fi" placeholder="Kesä 2027" maxLength={120} value={values.nameFi} onChange={(event) => set({ nameFi: event.target.value })} />}</AdminField>
        <AdminField label="Name in English" error={seasonErrors.nameEn}>{(control) => <input {...control} name="nameEn" autoComplete="off" lang="en" placeholder="Summer 2027" maxLength={120} value={values.nameEn} onChange={(event) => set({ nameEn: event.target.value })} />}</AdminField>
      </div>
      <DaysField label="First and last day of the season" values={values} limits={{}} opensOn={today} errors={seasonErrors} onChange={(days) => set(days)} />
      <NotesField value={values.notes} error={seasonErrors.notes} onChange={(notes) => set({ notes })} />
    </div>}

    {step === 1 && <>
      {failed && <AdminNote kind="blocking-error" title="The berries did not load." text={formatAdminQueryError(failed, "The berries did not load")} action={<AdminButton size="small" onClick={() => { options.retry(); copied.retry(); }}>Try again</AdminButton>} />}
      {!loaded && !failed && <p role="status">Loading the berries</p>}
      {loaded && products.length === 0 && <p>There is no berry to add. Save the season now, and add berries on the season page when there are products.</p>}
      {loaded && products.length > 0 && <div className="ui-season-add" data-litres={canPlanLitres || undefined}>
        <div className="ui-season-add-head" aria-hidden="true"><span>Berry</span><span>Days</span>{canPlanLitres && <><span>Litres / day</span><span>On</span></>}</div>
        {products.map((product) => <BerryRow key={product.id} product={product} values={shown(product)} limits={limitsOf(product)} plan={planOf(product)} canPlanLitres={canPlanLitres} problem={selected?.[product.id] && problem(product)} note={movedNote(product)} disabled={busy} open={openId === product.id}
          onToggle={() => setOpenId(openId === product.id ? "" : product.id)} onChange={(berry) => pick(product.id, berry)} onSeasonDays={back} />)}
      </div>}
      {leftOut.length > 0 && <p className="ui-field-hint">Left out: {names(leftOut)}, {leftOut.length === 1 ? "its product is" : "their products are"} archived.</p>}
      {tooMany && <AdminNote kind="blocking-error" title="Too many for one save." text={tooMany} />}
    </>}

    {step === 2 && <>
      {saved && startFailure && <AdminNote kind="partial-failure" title={`${saved.nameEn} is saved for later, but it did not start.`} text={`Its berries and litres are saved, and nothing is on sale yet. ${startFailure} Try Start selling again, or close: the season waits on the Seasons page.`} onClose={() => setStartFailure("")} />}
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.message} />}
      {chosen.length === 0 ? <p>No berries yet. You can add them on the season page later.</p>
        : <ul className="ui-season-setup-check" aria-label="Berries in this season">{chosen.map((product) => {
          const days = shown(product)!;
          const plan = planOf(product);
          const check = saleCheck(product, hasLitres(product));
          return <li key={product.id}>
            <AdminProductName color={product.color}>{optionName(product)}</AdminProductName>
            <span>{harvestDates(days)}<small>{dayCount(days)}</small></span>
            <span>{plan?.dates.length ? <>{litres(plan.capacityMl)} a day, {weekdaysText(selected![product.id].on)}<small>{litresSummary(plan)}</small></> : "No litres"}</span>
            <StateBadge state={check.state} />
            {check.reason && <small>{check.reason.charAt(0).toUpperCase()}{check.reason.slice(1)}.</small>}
          </li>;
        })}</ul>}
      {selling.length > 0 && <p className="ui-season-setup-sum"><CircleCheck aria-hidden="true" /><span><strong>Start selling:</strong> customers can reserve {names(selling.map((berry) => berry.toLowerCase()))} at once, for the days above.</span></p>}
      {!canStart && chosen.length > 0 && <p className="ui-field-hint">No berry has litres, so the season is saved for later. Plan litres in Availability, then start it.</p>}
    </>}
  </AdminDialog>;
}
