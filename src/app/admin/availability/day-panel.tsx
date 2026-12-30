"use client";

import { useEffect, useId, useRef } from "react";
import { Minus, Plus } from "lucide-react";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminHelp, AdminIconButton, AdminProductName } from "../ui/admin-controls";
import { AdminDialog } from "../ui/primitives";
import { panelDay, parseLitres, litresText, reasonText, type BerryDay } from "./day-model";
import type { ReactNode } from "react";

type Color = Parameters<typeof AdminProductName>[0]["color"];
export type DayPermissions = { canManage: boolean; canClose: boolean; canOverrideCutoff: boolean; canReadOrders: boolean; canReadProducts: boolean };
export type DayPanelProps = {
  berry: { id: string; name: string; color: Color };
  day: BerryDay;
  today: string;
  permissions: DayPermissions;
  /** What is typed as the capacity. */
  litres: string;
  onLitres: (litres: string) => void;
  /** Shown only after a try to save. */
  error: string | null;
  changed: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Asks for the reason, or whether to reopen. */
  onClosing: () => void;
  onCutoff: (open: boolean) => void;
  /** Why the last change did not go through. */
  failure: ReactNode;
};

const STEP_ML = 10_000;
/** The lowest capacity is what orders already hold (#722). */
export function litresError(text: string, reservedMl: number) {
  const ml = parseLitres(text);
  if (ml === null) return "Write the litres, for example 120.";
  return ml < reservedMl ? `At least ${orderLitres(reservedMl)}, because that is already reserved.` : null;
}

const editable = ({ day, permissions }: DayPanelProps) => permissions.canManage && !day.past && (day.row !== null || day.canPlan);
const ordersHref = ({ berry, day }: DayPanelProps) => `/admin/orders?${new URLSearchParams({ view: "ALL", preset: "CUSTOM", from: day.date, to: day.date, productId: berry.id })}`;

/** − litres +. The amount can be typed too. */
function LitresField({ label, help, litres, onLitres, error, day, large = false }: Pick<DayPanelProps, "litres" | "onLitres" | "error" | "day"> & { label: string; help: string; large?: boolean }) {
  const id = useId();
  const reservedMl = day.row?.reservedMl ?? 0;
  const ml = parseLitres(litres) ?? 0;
  const atLowest = ml <= reservedMl;
  return <div className="ui-field">
    <div className="ui-field-label"><label htmlFor={id}>{label}</label><AdminHelp about={label} text={help} /></div>
    <div className="ui-avail-stepper" data-large={large || undefined} data-invalid={error ? true : undefined}>
      <AdminIconButton label="10 litres less" icon={<Minus aria-hidden="true" />} aria-disabled={atLowest || undefined} onClick={() => onLitres(litresText(Math.max(reservedMl, ml - STEP_ML)))} />
      <span><input id={id} inputMode="decimal" autoComplete="off" value={litres} placeholder="0" size={Math.max(1, litres.length)} aria-invalid={error ? true : undefined} aria-describedby={`${id}-more`} onChange={(event) => onLitres(event.target.value)} /><span aria-hidden="true">L</span></span>
      <AdminIconButton label="10 litres more" icon={<Plus aria-hidden="true" />} onClick={() => onLitres(litresText(Math.max(reservedMl, ml + STEP_ML)))} />
    </div>
    <p id={`${id}-more`} className={error ? "ui-field-error" : "ui-field-hint"} role={error ? "alert" : undefined}>{error ?? (atLowest && reservedMl > 0 && ml === reservedMl ? `This is the lowest possible: ${orderLitres(reservedMl)} are reserved.` : "")}</p>
  </div>;
}

function Figures(props: DayPanelProps) {
  const { day, litres } = props;
  const typed = editable(props) ? parseLitres(litres) : null;
  const ownReservedMl = day.row?.reservedMl ?? 0;
  const leftMl = typed === null || day.state === "closed" ? day.leftMl : Math.max(0, typed - ownReservedMl);
  return <dl className="ui-avail-figures">
    {!editable(props) && <div><dt>Capacity</dt><dd>{day.row || (day.past && day.capacityMl > 0) ? orderLitres(day.row?.capacityMl ?? day.capacityMl) : "No plan"}</dd></div>}
    <div><dt>Reserved</dt><dd>{orderLitres(ownReservedMl)}</dd></div>
    {day.otherReservedMl > 0 && <div><dt>On other rows<AdminHelp about="other rows" text="Orders of this day that are outside this harvest. They are not part of the capacity, so leave litres for them." /></dt><dd>{orderLitres(day.otherReservedMl)}</dd></div>}
    {!day.past && <div><dt>Left to sell</dt><dd>{orderLitres(leftMl)}</dd></div>}
  </dl>;
}

const CAPACITY_HELP = "The most litres you will sell that day. It cannot go below what is already reserved.";

function DayNotes({ day, failure }: DayPanelProps) {
  return <>
    {failure}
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
      {day.row && !day.past && (permissions.canClose || permissions.canOverrideCutoff || day.state === "closed") && <div className="ui-avail-checks"><DayChecks {...props} /></div>}
      {permissions.canReadOrders && <AdminButtonLink href={ordersHref(props)}>See the orders</AdminButtonLink>}
      {changed && <div className="ui-avail-save"><AdminButton type="submit" kind="main" saving={saving}>Save day</AdminButton><AdminButton kind="quiet" disabled={saving} onClick={onDiscard}>Discard</AdminButton></div>}
    </form>
  </aside>;
}

/** From the bottom of a phone. */
export function DaySheet({ onClose, ...props }: DayPanelProps & { onClose: () => void }) {
  const { berry, day, today, permissions, changed, saving, onSave, onClosing } = props;
  const canSave = editable(props);
  const canClose = permissions.canClose && day.row !== null && !day.past;
  const closed = day.row !== null && (!day.row.acceptsOrders || day.row.manualSoldOut);
  return <AdminDialog title={`${berry.name}, ${day.date === today ? "today" : panelDay(day.date)}`} description={day.reservedMl > 0 ? `${orderLitres(day.reservedMl)} already reserved` : "Nothing is reserved yet"} busy={saving} cancelLabel={null} unsaved={changed} onClose={onClose} onSubmit={() => { if (!canSave) return; if (changed) onSave(); else onClose(); }}
    actions={(canSave || canClose) && <div className="ui-avail-actions">
      {canClose && <AdminButton disabled={saving} onClick={onClosing}>{closed ? "Reopen the day" : "Close the day"}</AdminButton>}
      {canSave && <AdminButton type="submit" kind="main" saving={saving}>Save</AdminButton>}
    </div>}>
    <DayNotes {...props} />
    {canSave && <LitresField {...props} large label="Litres you can sell" help={CAPACITY_HELP} />}
    <Figures {...props} />
    <DayChecks {...props} phone />
    {permissions.canReadOrders && <AdminButtonLink kind="quiet" href={ordersHref(props)}>See the orders</AdminButtonLink>}
  </AdminDialog>;
}
