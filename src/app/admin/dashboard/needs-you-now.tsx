"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CalendarX2, ChevronRight, CircleCheck, CircleDot, Clock3 } from "lucide-react";
import type { Dashboard } from "@/domain/dashboard";
import { TRIAGE_NEW_MINUTES } from "@/domain/order-triage";
import type { OrderStatus } from "@/domain/order-transitions";
import { waitingFor } from "../orders/detail/order-facts";
import { orderDay, orderLitres, orderMoney, orderStatusLabel, type ProductLabel } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminProductName } from "../ui/admin-controls";
import { AdminListState } from "../ui/admin-list";
import type { DashboardCapabilities } from "./dashboard-capabilities";

export type NeedsActionItem = NonNullable<Dashboard["needsAction"]>["items"][number];

/** Rows a phone shows before "Show all", so the cards below stay in reach. */
const PHONE_ROWS = 4;

/** Why the order is here, and whether it can still wait a moment. */
function why({ reason, status, waitingMinutes = 0, outstandingCents, fulfillmentDate }: NeedsActionItem): { text: string; fresh?: true } {
  switch (reason) {
    case "NEW": {
      const time = waitingFor(waitingMinutes).replace(/ minutes?$/, " min");
      return waitingMinutes >= TRIAGE_NEW_MINUTES ? { text: `New for ${time}` } : { text: waitingMinutes ? `New, ${time} ago` : "New, just now", fresh: true };
    }
    case "OVERDUE": return { text: `Was due ${orderDay(fulfillmentDate, { names: false })}` };
    case "IDENTITY_REVIEW": return { text: "Customer not clear" };
    case "ADDRESS_MISSING": return { text: "Address missing" };
    case "FEE_MISSING": return { text: "Delivery fee missing" };
    case "READY_UNPAID": return { text: `${status === "PICKED_UP" || status === "DELIVERED" ? "Handed over" : orderStatusLabel(status as OrderStatus)}, ${orderMoney(outstandingCents ?? 0)} unpaid` };
    case "EXCEPTION": return { text: `${orderStatusLabel(status as OrderStatus)}, check it` };
  }
}

function WhyIcon({ item }: { item: NeedsActionItem }) {
  const Icon = why(item).fresh ? CircleDot : item.reason === "OVERDUE" ? CalendarX2 : Clock3;
  return <Icon aria-hidden="true" />;
}

/** The one step that solves it, or "Open" when this person may only look. */
function step({ reason, orderId, outstandingCents }: NeedsActionItem, can: DashboardCapabilities, phone: boolean): { label: string; name?: string; href?: string } {
  const order = `/admin/orders/${orderId}`;
  if (reason === "NEW" && can.canTransitionOrders) return { label: "Confirm" };
  if (reason === "FEE_MISSING" && can.canUpdateOrders) return { label: "Set fee", href: order };
  if (reason === "ADDRESS_MISSING" && can.canUpdateOrders) return { label: "Add address", href: `${order}/edit` };
  if (reason === "READY_UNPAID" && can.canRecordPayment) return { label: phone ? `Take ${orderMoney(outstandingCents ?? 0)}` : "Take payment", href: order };
  if (reason === "IDENTITY_REVIEW" && can.canTransitionOrders) return { label: "Choose", name: "Choose customer", href: order };
  return { label: "Open", href: order };
}

type Props = {
  needsAction: NonNullable<Dashboard["needsAction"]>;
  products: ProductLabel[];
  capabilities: DashboardCapabilities;
  phone: boolean;
  /** The version each order had when it was confirmed here, until the row leaves. */
  confirming: Record<string, number>;
  onConfirm: (item: NeedsActionItem) => void;
  automation?: ReactNode;
  /** Set when every order of today is handed over and nothing is owed. `paid` is false for a person who may not see payments. */
  finished?: { orders: number; paid: boolean };
};

export function NeedsYouNow({ needsAction: { total, items }, products, capabilities, phone, confirming, onConfirm, automation, finished }: Props) {
  const [showAll, setShowAll] = useState(false);
  const shown = phone && !showAll ? items.slice(0, PHONE_ROWS) : items;
  const { canReadOrders } = capabilities;
  const canPlan = capabilities.canReadAvailability && capabilities.canPlanCapacity;
  const done = total === 0 ? finished : undefined;

  // The browser drops the focus when its row leaves. It goes to the step now in that place, or to the title after the last one.
  const area = useRef<HTMLElement>(null);
  const focusedPlace = useRef(-1);
  const steps = () => [...area.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []];
  useEffect(() => {
    if (focusedPlace.current < 0 || document.activeElement !== document.body) return;
    const left = steps();
    (left[Math.min(focusedPlace.current, left.length - 1)] ?? area.current?.querySelector<HTMLElement>("h2"))?.focus();
  }, [items]);

  function action(item: NeedsActionItem) {
    if (!canReadOrders) return null;
    const { label, name = label, href } = step(item, capabilities, phone);
    const button = { size: phone ? "medium" : "small", "aria-label": `${name}, ${item.publicReference}`, "data-step": "" } as const;
    return href ? <AdminButtonLink {...button} href={href}>{label}</AdminButtonLink>
      : <AdminButton {...button} saving={confirming[item.orderId] === item.version} onClick={() => onConfirm(item)}>{label}</AdminButton>;
  }
  const berries = ({ productId, productNameEn, volumeMl }: NeedsActionItem) =>
    <AdminProductName color={products.find(({ id }) => id === productId)?.color ?? null}>{productNameEn} {orderLitres(volumeMl).replace(" ", "\u00a0")}</AdminProductName>;
  const rest = total > items.length && canReadOrders && (!phone || showAll) && <Link className="ui-dash-rest" href="/admin/orders?view=TRIAGE">Show the rest in Orders<ChevronRight aria-hidden="true" /></Link>;

  return (
    <section ref={area} className="ui-dash-needs" data-done={done ? "" : undefined} aria-labelledby="ui-dash-needs-title"
      onFocus={(event) => { focusedPlace.current = steps().indexOf(event.target as HTMLElement); }} onBlur={() => { focusedPlace.current = -1; }}>
      <header>
        <h2 id="ui-dash-needs-title" tabIndex={-1}>Needs you now <span>{total}</span></h2>
        {automation}
        {canReadOrders && !phone && <AdminButtonLink kind="quiet" size="small" href="/admin/orders?view=TODAY">All of today<ArrowRight aria-hidden="true" /></AdminButtonLink>}
      </header>
      {done ? <AdminListState icon={<CircleCheck aria-hidden="true" />} tone="good" title="Everything is handled"
        text={`${done.orders === 1 ? "The only order of today is" : `All ${done.orders} orders of today are`} handed over${done.paid ? " and paid" : ""}.`}>
        {(canReadOrders || canPlan) && <>
          {canReadOrders && <AdminButtonLink href="/admin/orders?view=ALL&preset=TOMORROW">See tomorrow</AdminButtonLink>}
          {canPlan && <AdminButtonLink href="/admin/availability?plan=1">Plan capacity</AdminButtonLink>}
        </>}
      </AdminListState>
        : items.length === 0 ? <p className="ui-dash-empty">Nothing needs you now.</p>
        : phone ? <>
          <ul className="ui-dash-rows">{shown.map((item) => {
            const name = <><strong>{item.customerName ?? item.publicReference}</strong><span data-fresh={why(item).fresh}>{why(item).text}</span></>;
            return <li key={item.orderId}>{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{name}</Link> : <p>{name}</p>}{action(item)}</li>;
          })}</ul>
          {shown.length < items.length && <button type="button" className="ui-dash-rest" onClick={() => setShowAll(true)}>Show all {items.length}<ChevronRight aria-hidden="true" /></button>}
          {rest}
        </>
        : <div className="ui-dash-scroll"><table className="ui-list-table">
          <thead><tr><th scope="col">Why</th><th scope="col" className="ui-dash-order">Order</th>{canReadOrders && <th scope="col">Customer</th>}<th scope="col" className="ui-dash-berries">Berries</th>{canReadOrders && <th scope="col" className="ui-dash-step"><span className="sr-only">Next step</span></th>}</tr></thead>
          <tbody>{items.map((item) => <tr key={item.orderId}>
            <td><span className="ui-dash-why" data-fresh={why(item).fresh}><WhyIcon item={item} /><strong>{why(item).text}</strong></span></td>
            <td className="ui-dash-order">{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{item.publicReference}</Link> : item.publicReference}</td>
            {canReadOrders && <td>{item.customerName}</td>}
            <td>{berries(item)}</td>
            {canReadOrders && <td className="ui-dash-step">{action(item)}</td>}
          </tr>)}</tbody>
        </table>{rest}</div>}
    </section>
  );
}
