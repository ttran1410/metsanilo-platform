"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarPlus, ChevronLeft, ChevronRight, CircleAlert, Package } from "lucide-react";
import { getStartOfWeek } from "@/domain/availability-calendar";
import { subtractCalendarDays } from "@/lib/format";
import { permissionLabel } from "@/lib/permissions";
import { shortDay } from "../orders/form/order-form-parts";
import { orderLitres, type ProductLabel } from "../orders/list/order-presentation";
import { AdminConfirmDialog } from "../presentation";
import { useAdminListData } from "../shared/use-admin-list";
import { waitingDaysPath, waitingPeople, whoWaits, type WaitingDays } from "../waiting-list/waiting-list-requests";
import { useLeavingPage } from "../shared/use-leaving-page";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { AdminButton, AdminButtonLink, AdminIconButton, AdminProductName } from "../ui/admin-controls";
import { AdminHeaderActions, AdminHeading } from "../ui/admin-header-actions";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast, TOAST_MS } from "../ui/admin-messages";
import { CloseDayDialog, ReopenDayDialog } from "./day-dialogs";
import { berryDay, litresText, longDay, lowerFirst, onDay, parseLitres, weekRange, type AvailabilityData, type BerryDay } from "./day-model";
import { DayPanel, DaySheet, litresError, type DayPanelProps, type DayPermissions } from "./day-panel";
import { PlanCapacity } from "./plan-capacity";
import { createPressQueue } from "./press-queue";
import { applyPlans, outcomeOf, planRequest, previewPlan, updateDay } from "./requests";
import { availabilityUrl, parseAvailabilityAddress, type AvailabilityAddress } from "./url-state";
import "./availability.css";

type Berry = ProductLabel & { days: BerryDay[] };
type Failure = { title: string; text: string };
/** What a change does with the litres in the field: nothing, save what was typed, or save a press of − or +. */
type SavedDraft = "none" | "typed" | "step";

const share = ({ reservedMl, capacityMl }: BerryDay) => capacityMl > 0 ? Math.min(100, reservedMl / capacityMl * 100) : 0;
const barColor = (color: ProductLabel["color"]) => color ? `var(--ui-product-${color})` : "var(--ui-line-control)";
const Bar = ({ day, color }: { day: BerryDay; color: ProductLabel["color"] }) => <span className="ui-avail-bar" aria-hidden="true"><i style={{ width: `${share(day)}%`, background: barColor(color) } as CSSProperties} /></span>;
const total = (days: BerryDay[], litres: (day: BerryDay) => number) => days.reduce((sum, day) => sum + litres(day), 0);

export function Availability({ products, today, permissions }: { products: ProductLabel[]; /** In the shop's timezone. */ today: string; permissions: DayPermissions }) {
  const phone = usePhone();
  const address = parseAvailabilityAddress(new URLSearchParams(useSearchParams()));
  const date = address.startDate || today;
  const week = getStartOfWeek(date);
  const { data, failure: loadFailure, reload, retry } = useAdminListData<AvailabilityData>(`/api/admin/availability?startDate=${week}&days=7`, "availability", "Availability");
  const dates = Array.from({ length: 7 }, (_, index) => subtractCalendarDays(week, -index));
  // Only a reader of the waiting list sees who waits. Without its answer the week shows as before.
  const waitingList = useAdminListData<WaitingDays>(permissions.canReadWaitingList ? waitingDaysPath(dates[0], dates[6]) : null, "waiting-days", "The waiting list");
  const waitingOn = (productId: string, on: string) => waitingList.data?.days.find((item) => item.productId === productId && item.date === on);

  const berries: Berry[] = data ? products.flatMap((label) => {
    const product = data.products.find(({ id }) => id === label.id);
    return product ? [{ ...label, days: dates.map((day) => berryDay(data, product, day)) }] : [];
  }) : [];
  const berry = berries.find(({ id }) => id === address.productId) ?? berries[0];
  const day = berry?.days.find((item) => item.date === date);
  const cell = `${berry?.id}/${date}`;

  const [draft, setDraft] = useState<{ cell: string; litres: string; /** Set by − or +, which save by themselves. */ step?: boolean } | null>(null);
  const [tried, setTried] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** The day of the last saved press, for as long as the toast says the same. */
  const [savedStep, setSavedStep] = useState<string | null>(null);
  useEffect(() => {
    if (!savedStep) return;
    const timer = setTimeout(() => setSavedStep(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [savedStep]);
  /** A change is on its way, and then the numbers after it: `after` is what the page showed when it was saved. */
  const [saving, setSaving] = useState<{ after: AvailabilityData | null; draft: SavedDraft } | null>(null);
  if (saving?.after && saving.after !== data) {
    setSaving(null);
    // Litres typed since a press stay.
    if (saving.draft === "typed" || (saving.draft === "step" && draft?.step)) setDraft(null);
  }

  const savedLitres = day?.row ? litresText(day.row.capacityMl) : "";
  const litres = draft?.cell === cell ? draft.litres : savedLitres;
  const stepping = draft?.cell === cell && draft.step === true;
  /** Typed and not saved. */
  const changed = !stepping && litres !== savedLitres && (!day?.row || parseLitres(litres) !== day.row.capacityMl);
  const error = tried && changed ? litresError(litres, day?.row?.reservedMl ?? 0) : null;

  const { leavingTo, leave, stay } = useLeavingPage(changed && saving?.draft !== "typed");
  /** What a click asked for while there are unsaved litres. */
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  function forget() { setDraft(null); setSavedStep(null); setTried(false); setFailure(null); }
  /** Goes on at once, or asks first when typed litres would be lost. */
  function guard(next: () => void) {
    if (changed && saving?.draft !== "typed") { setWaiting(() => next); return false; }
    forget();
    next();
    return true;
  }

  function go(change: Partial<AvailabilityAddress>, push = false) {
    // A save can end after the person has left for another page.
    if (window.location.pathname !== "/admin/availability") return;
    // The question to reopen is about one day, so another day leaves it behind.
    const url = availabilityUrl({ ...parseAvailabilityAddress(new URLSearchParams(window.location.search)), ...("startDate" in change && { reopen: false }), ...change });
    if (push) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }
  const choose = (productId: string, chosen: string) => go({ productId, startDate: chosen === today ? "" : chosen });
  /** A week opens on its Monday, and this week on today. */
  function showWeek(monday: string) { guard(() => go({ startDate: monday === getStartOfWeek(today) ? "" : monday })); }

  const shown = useShown({ data, cell });

  async function change<Answer>(request: () => Promise<Answer>, done: (answer: Answer) => void, savesDraft: SavedDraft = "none") {
    const isPress = savesDraft === "step";
    // A press can follow another one before the new numbers are there.
    if (saving && !(isPress && saving.after)) return;
    setFailure(null);
    setSavedStep(null);
    setSaving({ after: null, draft: savesDraft });
    try {
      done(await request());
      setSaving({ after: shown().data ?? data, draft: savesDraft });
      reload();
      waitingList.reload();
    } catch (reason) {
      setSaving(null);
      const outcome = outcomeOf(reason);
      // Nobody waits for a press, so another day can be open by now.
      const other = isPress && shown().cell !== cell ? `${berry.nameEn} ${onDay(date, today)}` : null;
      if (outcome === "refused") {
        setFailure({ title: `${other ?? "The day"} was not changed.`, text: `${(reason as Error).message.replace(/\.$/, "")}.` });
      } else {
        setFailure(outcome === "stale"
          ? { title: `${other ?? "This day"} changed meanwhile.`, text: isPress ? "Your last press was not saved. These are the newest numbers. Press again if you still want it." : "Nothing was saved. Check the newest numbers, then try again." }
          : { title: `It is not known if ${other ?? "this"} was saved.`, text: "Check the newest numbers before you try again." });
        if (outcome === "unknown") void checkAdminConnection();
      }
      // Nothing typed is saved over a day that looks different now (#806). A refused amount stays, to be corrected.
      setDraft((current) => current && (current.cell !== cell || (outcome === "refused" && !current.step)) ? current : null);
      if (isPress || outcome !== "refused") reload();
    }
    setClosing(false);
    go({ reopen: false });
  }

  /** Says what was saved, how many wait for the berries, and who can get the litres now. */
  async function say(text: string, planned = { productIds: [berry.id], from: date, to: date }) {
    showAdminToast(text);
    const who = permissions.canReadWaitingList ? await whoWaits(planned.productIds, planned.from, planned.to) : null;
    if (who) showAdminToast(`${text}. ${who.text}`, who.next);
  }
  const sayLitres = (capacityMl: number) => void say(`${berry.nameEn} ${onDay(date, today)} is now ${orderLitres(capacityMl)}`);

  function save() {
    if (!day || !berry) return;
    const capacityMl = parseLitres(litres);
    if (capacityMl === null || litresError(litres, day.row?.reservedMl ?? 0)) { setTried(true); return; }
    const { row } = day;
    void change(async () => {
      if (row) return updateDay(row.id, { operation: "CAPACITY", expectedVersion: row.version, capacityMl });
      // A day without litres has no row yet. A plan for this berry and day makes it (#932).
      const plan = planRequest(berry.id, [date], capacityMl);
      return applyPlans([plan], [await previewPlan(plan)]);
    }, () => { sayLitres(capacityMl); setTried(false); setSheetOpen(false); }, "typed");
  }
  const [presses] = useState(createPressQueue);
  function step(capacityMl: number) {
    if (!day?.row || !berry) return;
    const { row } = day;
    setDraft({ cell, litres: litresText(capacityMl), step: true });
    setTried(false);
    if (presses.join(capacityMl)) return;
    void change(() => presses.save(row, capacityMl), (savedMl) => { setSavedStep(cell); sayLitres(savedMl); }, "step");
  }
  function close(reason: string) {
    const { row } = day!;
    void change(() => updateDay(row!.id, { operation: "SOLD_OUT", expectedVersion: row!.version, manualSoldOut: true, soldOutReason: reason }), () => {
      setSheetOpen(false);
      showAdminToast(`${date === today ? "Today" : longDay(date)} is closed for ${lowerFirst(berry.nameEn)}${noSales(day!)}`, { href: availabilityUrl({ startDate: date, productId: berry.id, reopen: true }), label: "Reopen" });
    });
  }
  function reopen() {
    const { row } = day!;
    void change(() => updateDay(row!.id, { operation: "SOLD_OUT", expectedVersion: row!.version, manualSoldOut: false }), () => {
      setSheetOpen(false);
      void say(`${date === today ? "Today" : longDay(date)} is open again for ${lowerFirst(berry.nameEn)}${day!.resumes ? `. Customers cannot order until ${day!.resumes}` : noSales(day!)}`);
    });
  }
  function setCutoff(open: boolean) {
    const { row } = day!;
    void change(() => updateDay(row!.id, { operation: "CUTOFF", expectedVersion: row!.version, cutoffOverride: open ? "OPEN" : null }), () => showAdminToast(`${berry.nameEn} ${onDay(date, today)} ${open ? "takes orders after the daily cutoff" : "follows the daily cutoff again"}`));
  }

  const isClosed = Boolean(day?.row && day.canChange && (!day.row.acceptsOrders || day.row.manualSoldOut));
  const planOpen = address.plan && permissions.canManage && berries.length > 0;
  const reopenOpen = address.reopen && isClosed && permissions.canClose && !planOpen;
  const range = weekRange(dates[0], dates[6], today);

  // A narrow phone does not show all seven days, so the chosen one comes into view.
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const chosen = chips.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (chips.current && chosen) chips.current.scrollLeft = chosen.offsetLeft - (chips.current.clientWidth - chosen.offsetWidth) / 2;
  }, [phone, date, planOpen]);

  /** Arrow keys move in the week, and Tab goes on to the day's details. */
  function moveInGrid(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
    if (!step || !berry) return;
    event.preventDefault();
    const next = berries[berries.indexOf(berry) + step[0]];
    const nextDate = dates[dates.indexOf(date) + step[1]];
    if (!next || !nextDate) return;
    const button = event.currentTarget.querySelector<HTMLElement>(`[data-cell="${CSS.escape(`${next.id}/${nextDate}`)}"]`);
    if (guard(() => choose(next.id, nextDate))) button?.focus();
  }

  const focusWhenShown = useFocusWhenShown(cell, data !== null);
  function openDay(chosen: string) { guard(() => { focusWhenShown(`${berry.id}/${chosen}`); choose(berry.id, chosen); }); }

  const note = failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />;
  const openPlan = () => { guard(() => go({ plan: true }, true)); };
  const panel: DayPanelProps | null = berry && day ? {
    berry: { id: berry.id, name: berry.nameEn, color: berry.color }, day, today, permissions: day.canChange ? permissions : { ...permissions, canManage: false, canClose: false, canOverrideCutoff: false }, litres, error, changed, saving: saving !== null, failure: note,
    onLitres: (typed) => setDraft({ cell, litres: typed }), onStep: step, stepsWait: saving !== null && !stepping, stepState: stepping && saving && !saving.after ? "saving" : savedStep === cell && !changed ? "saved" : null,
    onSave: save, onDiscard: forget, onClosing: () => { if (isClosed) go({ reopen: true }); else setClosing(true); }, onCutoff: setCutoff, onDay: openDay,
    waiting: waitingOn(berry.id, date), inLine: waitingList.data?.waiting.find(({ productId }) => productId === berry.id)?.people,
  } : null;

  const heading = <AdminHeading>{phone && planOpen ? "Plan many days" : "Availability"}</AdminHeading>;
  const plan = planOpen && data && berry && <PlanCapacity data={data} berries={berries} phone={phone} initial={planStart(berry, dates, today)} onClose={() => go({ plan: false })} onChanged={reload}
    onApplied={(count, planned) => { go({ plan: false }); void say(`Plan applied to ${count} ${count === 1 ? "day" : "days"}`, planned); reload(); waitingList.reload(); }} />;
  if (phone && plan) return <>{heading}{plan}</>;

  const ahead = berries.flatMap(({ days }) => days).filter(({ past }) => !past);
  const weekBar = <div className="ui-avail-week">
    <AdminIconButton kind={phone ? "quiet" : "second"} label="Previous week" icon={<ChevronLeft aria-hidden="true" />} onClick={() => showWeek(subtractCalendarDays(week, 7))} />
    {phone && <h2 aria-live="polite">{range}</h2>}
    <AdminIconButton kind={phone ? "quiet" : "second"} label="Next week" icon={<ChevronRight aria-hidden="true" />} onClick={() => showWeek(subtractCalendarDays(week, -7))} />
    {!phone && <><h2 aria-live="polite">{range}</h2><AdminButton kind="quiet" onClick={() => guard(() => go({ startDate: "" }))}>Today</AdminButton>
      {ahead.length > 0 && <p><strong>{orderLitres(total(ahead, ({ leftMl }) => leftMl))}</strong> left of {orderLitres(total(ahead, ({ capacityMl }) => capacityMl))}</p>}</>}
  </div>;

  const body = loadFailure ? <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="Availability did not load" text="Nothing was lost or changed. Check your connection and try again."><AdminButton kind="main" onClick={retry}>Try again</AdminButton></AdminListState>
    : !data ? <div className="ui-avail-loading" role="status"><span className="sr-only">Loading availability</span>{products.slice(0, 6).map(({ id }) => <i key={id} />)}</div>
      : !berry ? <AdminListState icon={<Package aria-hidden="true" />} title="No berries yet" text={permissions.canReadProducts ? "Add a product first. Then its litres can be planned here." : "Litres can be planned here when the shop has a product."}>{permissions.canReadProducts && <AdminButtonLink kind="main" href="/admin/products">Open products</AdminButtonLink>}</AdminListState>
        : null;

  return <>
    {heading}
    {permissions.canManage && !phone && (!data || berry) && <AdminHeaderActions><AdminButton kind="main" className="ui-avail-plan-open" icon={<CalendarPlus aria-hidden="true" />} onClick={openPlan}>Plan capacity</AdminButton></AdminHeaderActions>}
    <main className="ui-avail" aria-busy={data === null || undefined}>
      <section aria-label={`Week ${range}`}>
        {!permissions.canManage && <AdminNote kind="information" id="availability-view-only" title="You can look, but not change capacity." text={`Ask an admin for the permission “${permissionLabel("availability.write")}”.`} />}
        {weekBar}
        {phone && <div className="ui-avail-chips" ref={chips} role="group" aria-label="Day">{dates.map((item) => <button type="button" key={item} aria-pressed={item === date} onClick={() => choose(berry?.id ?? address.productId, item)}>{shortDay(item, today)}</button>)}</div>}
        {phone && !sheetOpen && note}
        {body ?? (phone ? <>
          <ul className="ui-avail-berries">{berries.map((item) => { const own = item.days[dates.indexOf(date)]; return <li key={item.id}><button type="button" onClick={() => { forget(); choose(item.id, date); setSheetOpen(true); }}>
            <span className="ui-avail-line"><AdminProductName color={item.color}>{item.nameEn}</AdminProductName><strong data-closed={own.state in NO_ORDERS || undefined}>{phoneFigure(own)}</strong></span>
            <Bar day={own} color={item.color} />
            <span className="ui-avail-quiet">{isEmpty(own) ? `No litres ${own.past ? "were" : "are"} planned` : `${orderLitres(own.reservedMl)} reserved of ${orderLitres(own.capacityMl)}`}{waitingOn(item.id, date) && `. Waiting: ${waitingPeople(waitingOn(item.id, date)!)}`}</span>
            <ChevronRight aria-hidden="true" />
          </button></li>; })}</ul>
          {permissions.canManage && <div className="ui-avail-plan"><AdminButton size="large" icon={<CalendarPlus aria-hidden="true" />} onClick={openPlan}>Plan many days</AdminButton></div>}
        </> : <>
          <div className="ui-avail-card"><div className="ui-avail-grid" role="grid" aria-label={`Litres left, ${range}`} onKeyDown={moveInGrid}>
            <div role="row"><span role="columnheader"><span className="sr-only">Berry</span></span>{dates.map((item) => <span role="columnheader" key={item} data-today={item === today || undefined}>{shortDay(item, today)}</span>)}</div>
            {berries.map((item) => <div role="row" key={item.id}>
              <span role="rowheader"><AdminProductName color={item.color}>{item.nameEn}</AdminProductName></span>
              {item.days.map((own) => { const chosen = item === berry && own.date === date; return <span role="gridcell" key={own.date} aria-selected={chosen}>
                <button type="button" data-cell={`${item.id}/${own.date}`} data-state={own.past && !isEmpty(own) ? "past" : own.state} tabIndex={chosen ? 0 : -1} aria-label={`${item.nameEn}, ${shortDay(own.date, today)}: ${cellText(own)}${waitingOn(item.id, own.date) ? `, ${waitingOn(item.id, own.date)!.people} waiting` : ""}`} onClick={() => { if (!chosen) guard(() => choose(item.id, own.date)); }}>
                  <strong>{isEmpty(own) ? "No plan" : own.past ? orderLitres(own.reservedMl) : stateWord(own) ?? orderLitres(own.leftMl)}</strong>
                  <Bar day={own} color={item.color} />
                  <small>{isEmpty(own) ? "" : own.past ? `of ${orderLitres(own.capacityMl)}` : `${orderLitres(own.reservedMl).replace(" L", "")} of ${orderLitres(own.capacityMl).replace(" L", "")}`}</small>
                  {waitingOn(item.id, own.date) && <em className="ui-avail-waiting">{waitingOn(item.id, own.date)!.people} waiting</em>}
                </button>
              </span>; })}
            </div>)}
            <div role="row" className="ui-avail-total"><span role="rowheader">All berries</span>{dates.map((item, index) => { const all = berries.map(({ days }) => days[index]); return <span role="gridcell" key={item}>{item < today ? <><strong>{orderLitres(total(all, ({ reservedMl }) => reservedMl))}</strong> reserved</> : <><strong>{orderLitres(total(all, ({ leftMl }) => leftMl))}</strong> left</>}</span>; })}</div>
          </div></div>
          <p className="ui-avail-legend"><span>Large number: litres you can still promise{dates[0] < today && ", on past days the litres reserved"}</span><span><span className="ui-avail-bar" aria-hidden="true"><i /></span>Reserved</span><span><i className="ui-avail-stripes" aria-hidden="true" />Customers cannot order</span></p>
        </>)}
      </section>
      {!phone && (panel ? <DayPanel {...panel} /> : !loadFailure && !data ? <aside className="ui-avail-panel" aria-hidden="true" /> : null)}
    </main>
    {plan}
    {phone && sheetOpen && panel && !closing && !reopenOpen && <DaySheet key={cell} {...panel} onClose={() => { forget(); setSheetOpen(false); }} />}
    {closing && berry && day?.row && !isClosed && <CloseDayDialog berry={berry.nameEn} day={day} today={today} phone={phone} saving={saving !== null} onClose={() => setClosing(false)} onSubmit={close} />}
    {reopenOpen && berry && day && <ReopenDayDialog berry={berry.nameEn} day={day} today={today} saving={saving !== null} onClose={() => go({ reopen: false })} onSubmit={reopen} />}
    {(waiting || leavingTo !== null) && <AdminConfirmDialog open title="Leave without saving?" description="The new capacity is not saved." confirmLabel="Discard the change" cancelLabel="Keep editing" destructive onCancel={() => { stay(); setWaiting(null); }} onConfirm={() => { forget(); setWaiting(null); if (waiting) waiting(); else leave(); }} />}
  </>;
}

/** Reads what the page shows by then, for a change that ends after more presses or on another day. */
function useShown<Value>(value: Value) {
  const newest = useRef(value);
  useEffect(() => { newest.current = value; });
  return useCallback(() => newest.current, []);
}

/** Moves the keyboard focus to a day in the week once it is chosen and loaded. The button in the panel that opened it is gone by then. */
function useFocusWhenShown(cell: string, loaded: boolean) {
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded || waiting.current !== cell) return;
    waiting.current = null;
    document.querySelector<HTMLElement>(`[data-cell="${CSS.escape(cell)}"]`)?.focus();
  }, [cell, loaded]);
  return useCallback((chosen: string) => { waiting.current = chosen; }, []);
}

/** Nothing was planned for the day, and no order holds litres on it. */
const isEmpty = (day: BerryDay) => day.state === "unplanned" && !day.capacityMl && !day.reservedMl;
/** Said after closing or reopening a day that never sells. */
const noSales = ({ sells, resumes }: BerryDay) => sells || resumes ? "" : ". Sales did not change";
/** Planned days that customers cannot order. */
const NO_ORDERS = { closed: "Closed", paused: "Paused", upcoming: "Not started" };
const stateWord = ({ state }: BerryDay) => state === "open" ? null : state === "unplanned" ? "No plan" : NO_ORDERS[state];
const phoneFigure = (day: BerryDay) => day.past ? "Past" : stateWord(day) ?? `${orderLitres(day.leftMl)} left`;
function cellText(day: BerryDay) {
  const reserved = `${orderLitres(day.reservedMl)} of ${orderLitres(day.capacityMl)} reserved`;
  if (isEmpty(day)) return "no plan";
  if (day.past) return reserved;
  if (day.state === "unplanned") return `no plan, ${orderLitres(day.reservedMl)} reserved`;
  return `${stateWord(day)?.toLowerCase() ?? `${orderLitres(day.leftMl)} left`}, ${reserved}`;
}

/** A plan starts with what is on screen: the chosen berry, the week from today on, and its litres when all days have the same. */
function planStart(berry: Berry, dates: string[], today: string) {
  const litres = new Set(berry.days.flatMap(({ row }) => row && row.capacityMl > 0 ? [row.capacityMl] : []));
  const fromToday = (date: string) => date < today ? today : date;
  return { berries: [berry.id], from: fromToday(dates[0]), to: fromToday(dates[6]), litres: litres.size === 1 ? litresText([...litres][0]) : "" };
}
