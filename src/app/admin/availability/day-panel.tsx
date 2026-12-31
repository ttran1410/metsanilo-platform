"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, LoaderCircle, MessageSquare, Minus, Plus } from "lucide-react";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminHelp, AdminIconButton, AdminProductName } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { inLineText, waitingHref, waitingPeople, type WaitingDay } from "../waiting-list/waiting-list-requests";
import { dayAndMonth, panelDay, parseLitres, litresText, reasonText, type BerryDay } from "./day-model";
import type { ReactNode } from "react";

type Color = Parameters<typeof AdminProductName>[0]["color"];
export type DayPermissions = { canManage: boolean; canClose: boolean; canOverrideCutoff: boolean; canReadOrders: boolean; canReadProducts: boolean; canReadWaitingList: boolean };
export type DayPanelProps = {
  berry: { id: string; name: string; color: Color };
  day: BerryDay;
  today: string;
  /** What the person may do with this day. */
  permissions: DayPermissions;
  /** What is typed as the capacity. */
  litres: string;
  onLitres: (litres: string) => void;
  /** Saves what − or + asks for at once. */
  onStep: (capacityMl: number) => void;
  /** Another change is on its way, so − and + wait. */
  stepsWait: boolean;
  /** How the last press is doing. */
  stepState: "saving" | "saved" | null;
  /** Shown only after a try to save. */
  error: string | null;
  changed: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Asks for the reason, or whether to reopen. */
  onClosing: () => void;
  onCutoff: (open: boolean) => void;
  /** Opens another day of the same berry. */
  onDay: (date: string) => void;
  /** Why the last change did not go through. */
  failure: ReactNode;
  /** Who waits for this berry on this day. Left out without `waiting_list.read`, and when nobody waits (#1197). */
  waiting?: WaitingDay;
  /** How many wait for this berry in all, on any day and without one (#1209). The same readers see it. */
  inLine?: number;
};

const STEP_ML = 5_000;
/** How long the pressed button shows a check. */
const CHECK_MS = 1_500;
/** The lowest capacity is what orders already hold (#722). */
export function litresError(text: string, reservedMl: number) {
  const ml = parseLitres(text);
  if (ml === null) return "Write the litres, for example 120.";
  return ml < reservedMl ? `At least ${orderLitres(reservedMl)}, because that is already reserved.` : null;
}

const editable = ({ day, permissions }: DayPanelProps) => permissions.canManage && day.canChange;
const ordersHref = ({ berry, day }: DayPanelProps) => `/admin/orders?${new URLSearchParams({ view: "ALL", preset: "CUSTOM", from: day.date, to: day.date, productId: berry.id })}`;

/** − litres +. The amount can be typed too. */
function LitresField({ label, help, litres, onLitres, onStep, stepsWait, stepState, changed, error, day, large = false }: Pick<DayPanelProps, "changed" | "litres" | "onLitres" | "onStep" | "stepsWait" | "stepState" | "error" | "day"> & { label: string; help: string; /** On a phone, where the panel covers the toast. */ large?: boolean }) {
  const id = useId();
  const reservedMl = day.row?.reservedMl ?? 0;
  const ml = parseLitres(litres) ?? 0;
  const lowest = ml <= reservedMl;
  /** The button pressed last, until its check has been seen. */
  const [pressed, setPressed] = useState<number | null>(null);
  useEffect(() => {
    if (stepState === "saving" || pressed === null) return;
    const timer = setTimeout(() => setPressed(null), stepState === "saved" ? CHECK_MS : 0);
    return () => clearTimeout(timer);
  }, [stepState, pressed]);

  function step(change: number) {
    const next = Math.max(reservedMl, ml + change);
    if (stepsWait || next === ml) return;
    // A typed amount goes on sale only with Save, and so does the first one of a day.
    if (changed || !day.row) { onLitres(litresText(next)); return; }
    setPressed(change);
    onStep(next);
  }
  const stepButton = (change: number, name: string, icon: ReactNode) => {
    const turning = pressed === change && stepState === "saving";
    const saved = pressed === change && stepState === "saved";
    return <AdminIconButton label={name} icon={turning ? <LoaderCircle aria-hidden="true" /> : saved ? <Check aria-hidden="true" /> : icon} aria-busy={turning || undefined} aria-disabled={stepsWait || (change < 0 && lowest && !turning) || undefined} onClick={() => step(change)} />;
  };

  const limit = lowest && reservedMl > 0;
  const hint = stepState === "saving" ? "Saving…"
    : stepState === "saved" ? <span className="ui-avail-saved"><Check aria-hidden="true" />Saved{limit && `. ${orderLitres(reservedMl)} are reserved, so this is the lowest.`}</span>
      : limit ? `This is the lowest possible: ${orderLitres(reservedMl)} are reserved.`
        : changed && day.row ? "Not saved yet. Save to keep this amount." : day.row ? "− and + save at once, 5 L at a time." : "Type the litres for this day, then save.";
  return <div className="ui-field">
    <div className="ui-field-label"><label htmlFor={id}>{label}</label><AdminHelp about={label} text={help} /></div>
    <div className="ui-avail-stepper" data-large={large || undefined} data-invalid={error ? true : undefined}>
      {stepButton(-STEP_ML, "5 litres less", <Minus aria-hidden="true" />)}
      <span><input id={id} inputMode="decimal" autoComplete="off" value={litres} placeholder="0" size={Math.max(1, litres.length)} aria-invalid={error ? true : undefined} aria-describedby={`${id}-more`} onChange={(event) => onLitres(event.target.value)} /><span aria-hidden="true">L</span></span>
      {stepButton(STEP_ML, "5 litres more", <Plus aria-hidden="true" />)}
    </div>
    <p id={`${id}-more`} className={error ? "ui-field-error" : "ui-field-hint"} role={error ? "alert" : large ? "status" : undefined}>{error ?? hint}</p>
  </div>;
}

function Figures(props: DayPanelProps) {
  const { day, litres } = props;
  const typed = editable(props) ? parseLitres(litres) : null;
  const ownReservedMl = day.row?.reservedMl ?? 0;
  const leftMl = typed === null || !day.sells || day.state === "closed" ? day.leftMl : Math.max(0, typed - ownReservedMl);
  return <dl className="ui-avail-figures">
    {!editable(props) && <div><dt>Capacity</dt><dd>{day.row || (day.past && day.capacityMl > 0) ? orderLitres(day.row?.capacityMl ?? day.capacityMl) : "No plan"}</dd></div>}
    <div><dt>Reserved</dt><dd>{orderLitres(ownReservedMl)}</dd></div>
    {day.otherReservedMl > 0 && <div><dt>On other rows<AdminHelp about="other rows" text="Orders of this day that are outside this harvest. They are not part of the capacity, so leave litres for them." /></dt><dd>{orderLitres(day.otherReservedMl)}</dd></div>}
    {!day.past && <div><dt>Left to sell</dt><dd>{orderLitres(leftMl)}</dd></div>}
    {props.waiting && <div><dt>Waiting</dt><dd>{waitingPeople(props.waiting)}</dd></div>}
  </dl>;
}

/** The main step when somebody can get the litres now. */
function WaitingLink({ waiting, quiet = false }: { waiting?: WaitingDay; quiet?: boolean }) {
  if (!waiting) return null;
  return <AdminButtonLink kind={waiting.toContact ? "main" : quiet ? "quiet" : "second"} icon={<MessageSquare aria-hidden="true" />} href={waitingHref(waiting)}>{waiting.toContact ? "See who can get them" : "See who waits"}</AdminButtonLink>;
}

const CAPACITY_HELP = "The most litres you will sell that day. It cannot go below what is already reserved.";

function DayNotes({ day, failure, onDay }: DayPanelProps) {
  const opensOn = day.block?.opensOn;
  return <>
    {failure}
    {day.block && <AdminNote kind="blocking-warning" title={day.block.title} text={day.block.text} action={opensOn && <AdminButton onClick={() => onDay(opensOn)}>Go to {dayAndMonth(opensOn)}</AdminButton>} />}
    {day.note && <p className="ui-avail-quiet">{day.note}</p>}
    {day.past && <p className="ui-avail-quiet">A past day cannot be changed.</p>}
  </>;
}

function DayChecks({ day, permissions, saving, onClosing, onCutoff, phone }: DayPanelProps & { phone?: boolean }) {
  if (!day.row || day.past) return null;
  const reason = day.row.manualSoldOutReason;
  return <>
    {permissions.canClose && !phone && <label className="ui-avail-check"><input type="checkbox" checked={!day.row.acceptsOrders || day.row.manualSoldOut} aria-disabled={saving || undefined} onChange={() => { if (!saving) onClosing(); }} />Close this day to customers</label>}
    {reason && <p className="ui-avail-quiet">Closed: {reasonText(reason)}</p>}
    {!reason && day.state === "closed" && day.sells && (phone || !permissions.canClose) && <p className="ui-avail-quiet">Closed to customers.</p>}
    {permissions.canOverrideCutoff && <span className="ui-avail-check-row"><label className="ui-avail-check"><input type="checkbox" checked={day.row.cutoffOverride === "OPEN"} aria-disabled={saving || undefined} onChange={(event) => { if (!saving) onCutoff(event.target.checked); }} />Take orders after the daily cutoff</label><AdminHelp about="the daily cutoff" text="Same-day orders normally end at the time set in Settings. Tick this to keep this day open longer." /></span>}
  </>;
}

/** Beside the week, on a computer. */
export function DayPanel(props: DayPanelProps) {
  const { berry, day, permissions, changed, saving, onSave, onDiscard } = props;
  // Save and Discard go once nothing is unsaved. The keyboard focus then stays with the litres.
  const form = useRef<HTMLFormElement>(null);
  const wasChanged = useRef(changed);
  useEffect(() => {
    if (wasChanged.current && !changed && document.activeElement === document.body) form.current?.querySelector("input")?.focus();
    wasChanged.current = changed;
  }, [changed]);
  return <aside className="ui-avail-panel" aria-label="Day details">
    <header><h2><AdminProductName color={berry.color}>{berry.name}</AdminProductName></h2><p>{panelDay(day.date)}</p></header>
    <form noValidate ref={form} onSubmit={(event) => { event.preventDefault(); if (changed && !saving) onSave(); }}>
      <DayNotes {...props} />
      {editable(props) && <LitresField {...props} label="Capacity" help={CAPACITY_HELP} />}
      <Figures {...props} />
      {day.row && !day.past && (permissions.canClose || permissions.canOverrideCutoff || (day.state === "closed" && (day.sells || day.row.manualSoldOutReason))) && <div className="ui-avail-checks"><DayChecks {...props} /></div>}
      <WaitingLink waiting={props.waiting} />
      {permissions.canReadOrders && <AdminButtonLink href={ordersHref(props)}>See the orders</AdminButtonLink>}
      {changed && <div className="ui-avail-save"><AdminButton type="submit" kind="main" saving={saving}>Save day</AdminButton><AdminButton kind="quiet" disabled={saving} onClick={onDiscard}>Discard</AdminButton></div>}
    </form>
  </aside>;
}

/** From the bottom of a phone. */
export function DaySheet({ onClose, ...props }: DayPanelProps & { onClose: () => void }) {
  const { berry, day, today, permissions, changed, saving, stepState, onSave, onClosing } = props;
  const canSave = editable(props);
  const canClose = permissions.canClose && day.row !== null && !day.past;
  const closed = day.row !== null && (!day.row.acceptsOrders || day.row.manualSoldOut);
  return <AdminDialog title={`${berry.name}, ${day.date === today ? "today" : panelDay(day.date)}`} description={day.reservedMl > 0 ? `${orderLitres(day.reservedMl)} already reserved` : "Nothing is reserved yet"} busy={saving && stepState === null} cancelLabel={null} unsaved={changed} onClose={onClose} onSubmit={() => { if (!canSave) return; if (changed) onSave(); else onClose(); }}
    actions={(canSave || canClose) && <div className="ui-avail-actions">
      {canClose && <AdminButton disabled={saving} onClick={onClosing}>{closed ? "Reopen the day" : "Close the day"}</AdminButton>}
      {canSave && <AdminButton type="submit" kind="main" saving={saving && stepState === null}>{changed || !day.row ? "Save" : "Done"}</AdminButton>}
    </div>}>
    <DayNotes {...props} />
    {canSave && <LitresField {...props} large label="Litres you can sell" help={CAPACITY_HELP} />}
    <Figures {...props} />
    <DayChecks {...props} phone />
    <WaitingLink waiting={props.waiting} quiet />
    {/* The message after a press of − or + stands behind this sheet. */}
    {!props.waiting && !!props.inLine && !day.past && <><p className="ui-avail-quiet">{inLineText(props.inLine)}.</p><AdminButtonLink kind="quiet" href={waitingHref({ productId: berry.id, toContact: 0 })}>See who</AdminButtonLink></>}
    {permissions.canReadOrders && <AdminButtonLink kind="quiet" href={ordersHref(props)}>See the orders</AdminButtonLink>}
  </AdminDialog>;
}
