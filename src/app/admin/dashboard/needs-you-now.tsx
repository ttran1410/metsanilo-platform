"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CalendarX2, ChevronRight, CircleCheck, CircleDot, Clock3, MessageSquare } from "lucide-react";
import type { Dashboard } from "@/domain/dashboard";
import { TRIAGE_NEW_MINUTES } from "@/domain/order-triage";
import type { OrderStatus } from "@/domain/order-transitions";
import { waitingFor } from "../orders/detail/order-facts";
import { orderDay, orderLitres, orderMoney, orderStatusLabel, type ProductLabel } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminProductName } from "../ui/admin-controls";
import { AdminListState } from "../ui/admin-list";
import type { DashboardCapabilities } from "./dashboard-capabilities";

export type NeedsActionItem = NonNullable<Dashboard["needsAction"]>["items"][number];
/** Somebody on the waiting list who can get the berries now (#1197). */
export type WaitingItem = NonNullable<Dashboard["waitingList"]>[number];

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

/** "Free today", "Free tomorrow" or "Free on 6 Aug": the day the person waits for has litres left. */
const freeOn = ({ fulfillmentDate }: WaitingItem) => { const day = orderDay(fulfillmentDate); return day.includes(" ") ? `Free on ${day}` : `Free ${day}`; };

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
  /** Shown above the orders. Empty for a person who may not read the waiting list. */
  waiting: WaitingItem[];
  /** Says that the waiting list did not load, in its place, with a way to try again. The day is then never finished. */
  waitingFailed?: ReactNode;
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

export function NeedsYouNow({ needsAction: { total: orderTotal, items }, waiting, waitingFailed, products, capabilities, phone, confirming, onConfirm, automation, finished }: Props) {
  const [showAll, setShowAll] = useState(false);
  const total = orderTotal + waiting.length;
  const waitingShown = phone && !showAll ? waiting.slice(0, PHONE_ROWS) : waiting;
  const shown = phone && !showAll ? items.slice(0, PHONE_ROWS - waitingShown.length) : items;
  const { canReadOrders } = capabilities;
  const canPlan = capabilities.canReadAvailability && capabilities.canPlanCapacity;
  const done = total === 0 && !waitingFailed ? finished : undefined;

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
  const berries = ({ productId, productNameEn, volumeMl }: Pick<NeedsActionItem, "productId" | "productNameEn" | "volumeMl">) =>
    <AdminProductName color={products.find(({ id }) => id === productId)?.color ?? null}>{productNameEn} {orderLitres(volumeMl).replace(" ", "\u00a0")}</AdminProductName>;
  // Writing opens the place with its message; a person who may only read opens it.
  const place = (item: WaitingItem) => `/admin/waiting-list?view=to_contact&open=${encodeURIComponent(item.id)}`;
  const write = (item: WaitingItem) => {
    const label = capabilities.canWriteWaitingList ? "Write" : "Open";
    return <AdminButtonLink size={phone ? "medium" : "small"} aria-label={`${label}, ${item.name}`} data-step="" href={place(item)}>{label}</AdminButtonLink>;
  };
  const rest = orderTotal > items.length && canReadOrders && (!phone || showAll) && <Link className="ui-dash-rest" href="/admin/orders?view=TRIAGE">Show the rest in Orders<ChevronRight aria-hidden="true" /></Link>;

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
        : total === 0 ? waitingFailed || <p className="ui-dash-empty">Nothing needs you now.</p>
        : phone ? <>
          {waitingFailed}
          <ul className="ui-dash-rows">{waitingShown.map((item) => <li key={item.id}>
            <Link href={place(item)}><strong>{item.name}</strong><span>{freeOn(item)}</span></Link>{write(item)}
          </li>)}{shown.map((item) => {
            const name = <><strong>{item.customerName ?? item.publicReference}</strong><span data-fresh={why(item).fresh}>{why(item).text}</span></>;
            return <li key={item.orderId}>{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{name}</Link> : <p>{name}</p>}{action(item)}</li>;
          })}</ul>
          {waitingShown.length + shown.length < waiting.length + items.length && <button type="button" className="ui-dash-rest" onClick={() => setShowAll(true)}>Show all {waiting.length + items.length}<ChevronRight aria-hidden="true" /></button>}
          {rest}
        </>
        : <div className="ui-dash-scroll">{waitingFailed}<table className="ui-list-table">
          <thead><tr><th scope="col">Why</th><th scope="col" className="ui-dash-order">Where</th>{(canReadOrders || waiting.length > 0) && <th scope="col">Customer</th>}<th scope="col" className="ui-dash-berries">Berries</th>{(canReadOrders || waiting.length > 0) && <th scope="col" className="ui-dash-step"><span className="sr-only">Next step</span></th>}</tr></thead>
          <tbody>{waiting.map((item) => <tr key={item.id}>
            <td><span className="ui-dash-why"><MessageSquare aria-hidden="true" /><strong>{freeOn(item)}</strong></span></td>
            <td className="ui-dash-order"><Link href="/admin/waiting-list?view=to_contact">Waiting list</Link></td>
            <td>{item.name}</td>
            <td>{berries({ ...item, volumeMl: item.wantedMl })}</td>
            <td className="ui-dash-step">{write(item)}</td>
          </tr>)}{items.map((item) => <tr key={item.orderId}>
            <td><span className="ui-dash-why" data-fresh={why(item).fresh}><WhyIcon item={item} /><strong>{why(item).text}</strong></span></td>
            <td className="ui-dash-order">{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{item.publicReference}</Link> : item.publicReference}</td>
            {canReadOrders ? <td>{item.customerName}</td> : waiting.length > 0 && <td />}
            <td>{berries(item)}</td>
            {canReadOrders ? <td className="ui-dash-step">{action(item)}</td> : waiting.length > 0 && <td />}
          </tr>)}</tbody>
        </table>{rest}</div>}
    </section>
  );
}
