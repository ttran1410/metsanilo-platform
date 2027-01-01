"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CalendarX2, ChevronRight, CircleCheck, CircleDot, Clock3, Inbox, MessageCircleQuestionMark, MessageSquare } from "lucide-react";
import { LATE_ANSWER_HOURS } from "@/domain/answer-hours";
import type { Dashboard } from "@/domain/dashboard";
import { TRIAGE_NEW_MINUTES } from "@/domain/order-triage";
import type { OrderStatus } from "@/domain/order-transitions";
import { shownName } from "../inbox/inbox-presentation";
import { waitingFor } from "../orders/detail/order-facts";
import { orderDay, orderLitres, orderMoney, orderStatusLabel, type ProductLabel } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminProductName } from "../ui/admin-controls";
import { AdminListState } from "../ui/admin-list";
import type { DashboardCapabilities } from "./dashboard-capabilities";

export type NeedsActionItem = NonNullable<Dashboard["needsAction"]>["items"][number];
/** Somebody on the waiting list who can get the berries now (#1197). */
export type WaitingItem = NonNullable<Dashboard["waitingList"]>[number];

/** Who waits in the inbox, and whether nobody watches the chat today (#1203). */
export type InboxWork = NonNullable<Dashboard["inbox"]>;

/** Rows a phone shows before "Show all", so the cards below stay in reach. */
const PHONE_ROWS = 4;

/** Why the order is here, and whether it can still wait a moment. */
function why({ reason, status, waitingMinutes = 0, fromChat, outstandingCents, toReturnCents, fulfillmentDate }: NeedsActionItem): { text: string; fresh?: true } {
  switch (reason) {
    case "NEW": {
      const time = waitingFor(waitingMinutes).replace(/ minutes?$/, " min");
      const chat = fromChat ? ", from the chat" : "";
      return waitingMinutes >= TRIAGE_NEW_MINUTES ? { text: `New for ${time}${chat}` } : { text: `${waitingMinutes ? `New, ${time} ago` : "New, just now"}${chat}`, fresh: true };
    }
    case "CANCEL_REQUEST": return { text: "Asks to cancel" };
    case "OVERDUE": return { text: `Was due ${orderDay(fulfillmentDate, { names: false })}` };
    case "IDENTITY_REVIEW": return { text: "Customer not clear" };
    case "ADDRESS_MISSING": return { text: "Address missing" };
    case "FEE_MISSING": return { text: "Delivery fee missing" };
    case "READY_UNPAID": return { text: `${status === "PICKED_UP" || status === "DELIVERED" ? "Handed over" : orderStatusLabel(status as OrderStatus)}, ${orderMoney(outstandingCents ?? 0)} unpaid` };
    case "MONEY_TO_RETURN": return { text: `${orderMoney(toReturnCents ?? 0)} to return` };
    case "EXCEPTION": return { text: `${orderStatusLabel(status as OrderStatus)}, check it` };
  }
}

/** "Free today", "Free tomorrow" or "Free on 6 Aug": the day the person waits for has litres left. */
const freeOn = ({ fulfillmentDate }: WaitingItem) => { const day = orderDay(fulfillmentDate); return day.includes(" ") ? `Free on ${day}` : `Free ${day}`; };

/** A customer waits for the first answer, or has not seen the last one. */
const wrote = ({ answerNotSeen, late, free }: InboxWork["items"][number]) => {
  const and = free ? ", and berries are free" : "";
  return answerNotSeen ? { text: `Answer not seen${and}` } : late ? { text: `Waiting over ${LATE_ANSWER_HOURS} hours${and}` } : { text: free ? `Wrote${and}` : "Wrote to you", fresh: true as const };
};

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
  /** Undefined for a person who may not read the inbox, and before the first conversation. */
  inbox?: InboxWork;
  /** Says that the waiting list or the inbox did not load, with a way to try again. The day is then never finished. */
  peopleFailed?: ReactNode;
  products: ProductLabel[];
  capabilities: DashboardCapabilities;
  phone: boolean;
  /** The version each order had when it was confirmed here, until the row leaves. */
  confirming: Record<string, number>;
  onConfirm: (item: NeedsActionItem) => void;
  /** The press on "I’m watching" is being saved. */
  watching: boolean;
  onWatch: () => void;
  automation?: ReactNode;
  /** Set when every order of today is handed over and nothing is owed. `paid` is false for a person who may not see payments. */
  finished?: { orders: number; paid: boolean };
};

export function NeedsYouNow({ needsAction: { total: orderTotal, items }, waiting, inbox, peopleFailed, products, capabilities, phone, confirming, onConfirm, watching, onWatch, automation, finished }: Props) {
  const [showAll, setShowAll] = useState(false);
  const writers = inbox?.items ?? [];
  const nobodyWatches = inbox?.nobodyWatches ?? false;
  const total = orderTotal + waiting.length + (inbox?.total ?? 0) + Number(nobodyWatches);
  /** Rows about people show their names and steps also to somebody who may not read orders. */
  const people = waiting.length + writers.length > 0 || nobodyWatches;
  const { canReadOrders } = capabilities;
  const canPlan = capabilities.canReadAvailability && capabilities.canPlanCapacity;
  const done = total === 0 && !peopleFailed ? finished : undefined;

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
  const chat = (id: string) => `/admin/inbox?open=${encodeURIComponent(id)}`;
  const reply = (item: InboxWork["items"][number]) => {
    const label = capabilities.canReplyInInbox && !item.answerNotSeen ? "Reply" : "Open";
    return <AdminButtonLink size={phone ? "medium" : "small"} aria-label={`${label}, ${shownName(item.name)}`} data-step="" href={chat(item.id)}>{label}</AdminButtonLink>;
  };
  const watch = capabilities.canReplyInInbox
    ? <AdminButton size={phone ? "medium" : "small"} data-step="" saving={watching} onClick={onWatch}>I’m watching</AdminButton>
    : <AdminButtonLink size={phone ? "medium" : "small"} aria-label="Open, Inbox" data-step="" href="/admin/inbox">Open</AdminButtonLink>;
  const rest = orderTotal > items.length && canReadOrders && (!phone || showAll) && <Link className="ui-dash-rest" href="/admin/orders?view=TRIAGE">Show the rest in Orders<ChevronRight aria-hidden="true" /></Link>;
  const phoneRows = !phone ? [] : [
    ...waiting.map((item) => <li key={item.id}><Link href={place(item)}><strong>{item.name}</strong><span>{freeOn(item)}</span></Link>{write(item)}</li>),
    ...writers.map((item) => <li key={item.id}><Link href={chat(item.id)}><strong>{shownName(item.name)}</strong><span data-fresh={wrote(item).fresh}>{wrote(item).text}</span></Link>{reply(item)}</li>),
    ...items.map((item) => {
      const name = <><strong>{item.customerName ?? item.publicReference}</strong><span data-fresh={why(item).fresh}>{why(item).text}</span></>;
      return <li key={item.orderId}>{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{name}</Link> : <p>{name}</p>}{action(item)}</li>;
    }),
    ...nobodyWatches ? [<li key="watch"><Link href="/admin/inbox"><strong>Website chat</strong><span>Nobody watches today</span></Link>{watch}</li>] : [],
  ];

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
        : total === 0 ? peopleFailed || <p className="ui-dash-empty">Nothing needs you now.</p>
        : phone ? <>
          {peopleFailed}
          <ul className="ui-dash-rows">{phoneRows.slice(0, showAll ? undefined : PHONE_ROWS)}</ul>
          {!showAll && phoneRows.length > PHONE_ROWS && <button type="button" className="ui-dash-rest" onClick={() => setShowAll(true)}>Show all {phoneRows.length}<ChevronRight aria-hidden="true" /></button>}
          {rest}
        </>
        : <div className="ui-dash-scroll">{peopleFailed}<table className="ui-list-table">
          <thead><tr><th scope="col">Why</th><th scope="col" className="ui-dash-order">Where</th>{(canReadOrders || people) && <th scope="col">Customer</th>}<th scope="col" className="ui-dash-berries">Berries</th>{(canReadOrders || people) && <th scope="col" className="ui-dash-step"><span className="sr-only">Next step</span></th>}</tr></thead>
          <tbody>{waiting.map((item) => <tr key={item.id}>
            <td><span className="ui-dash-why"><MessageSquare aria-hidden="true" /><strong>{freeOn(item)}</strong></span></td>
            <td className="ui-dash-order"><Link href="/admin/waiting-list?view=to_contact">Waiting list</Link></td>
            <td>{item.name}</td>
            <td>{berries({ ...item, volumeMl: item.wantedMl })}</td>
            <td className="ui-dash-step">{write(item)}</td>
          </tr>)}{writers.map((item) => <tr key={item.id}>
            <td><span className="ui-dash-why" data-fresh={wrote(item).fresh}><Inbox aria-hidden="true" /><strong>{wrote(item).text}</strong></span></td>
            <td className="ui-dash-order"><Link href="/admin/inbox">Inbox</Link></td>
            <td>{shownName(item.name)}</td>
            <td>{item.free && berries({ ...item.free, volumeMl: item.free.wantedMl })}</td>
            <td className="ui-dash-step">{reply(item)}</td>
          </tr>)}{items.map((item) => <tr key={item.orderId}>
            <td><span className="ui-dash-why" data-fresh={why(item).fresh}><WhyIcon item={item} /><strong>{why(item).text}</strong></span></td>
            <td className="ui-dash-order">{canReadOrders ? <Link href={`/admin/orders/${item.orderId}`}>{item.publicReference}</Link> : item.publicReference}</td>
            {canReadOrders ? <td>{item.customerName}</td> : people && <td />}
            <td>{berries(item)}</td>
            {canReadOrders ? <td className="ui-dash-step">{action(item)}</td> : people && <td />}
          </tr>)}{nobodyWatches && <tr>
            <td><span className="ui-dash-why"><MessageCircleQuestionMark aria-hidden="true" /><strong>Nobody watches today</strong></span></td>
            <td className="ui-dash-order"><Link href="/admin/inbox">Inbox</Link></td>
            <td>Website chat</td>
            <td />
            <td className="ui-dash-step">{watch}</td>
          </tr>}</tbody>
        </table>{rest}</div>}
    </section>
  );
}
