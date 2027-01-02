"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, CircleCheck, Hand, PackageCheck, Search, SearchX, Truck } from "lucide-react";
import type { PaymentMethod } from "@/domain/payment-methods";
import { formatPhone, phoneSearch } from "@/domain/phone-number";
import { shopCountry } from "../../shared/shop-location";
import { AdminBadge, AdminButton } from "../../ui/admin-controls";
import { AdminListState } from "../../ui/admin-list";
import type { AdminOrder } from "../types/admin-order";
import { CancelRequestMark } from "./cancel-request-mark";
import { CustomerMessageLines } from "./customer-message";
import { HandoverPanel } from "./handover-panel";
import type { BoardProps } from "./order-day-board";
import { OrderBerries, orderDueCents, orderMoney, OrderPayment, OrderStatusBadge, realOrders } from "./order-presentation";
import { TestOrderMark } from "./test-order-mark";

export type HandoverProps = { methods: PaymentMethod[]; canRecordPayment: boolean; openId: string; onOpen: (id: string) => void; onSaving: (id: string, saving: boolean) => void };

/** Moves the focus once the panel is gone: closing gives it back to the row, which leaves the list a moment later. */
export function useFocusAfterHandover(openId: string | undefined, focus: () => void) {
  const handedOver = useRef(false);
  useEffect(() => {
    if (openId || !handedOver.current) return;
    handedOver.current = false;
    focus();
  });
  return () => { handedOver.current = true; };
}

/** A name, an order number, or any part of the phone number, also when it is typed as 040… and saved as +358 40…. */
function matches(order: AdminOrder, search: string) {
  const text = search.trim().toLowerCase();
  if (`${order.customerName} ${order.publicReference}`.toLowerCase().includes(text)) return true;
  // The last digits of a number can start with a zero too.
  return [phoneSearch(text, shopCountry()), text.replace(/\s/g, "")].some((number) => number && /^\+?\d+$/.test(number) && order.mobile?.includes(number));
}

export function PickupDesk({ orders, products, phone, canTransition, methods, canRecordPayment, openId, onOpen, onSaving }: BoardProps & HandoverProps) {
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pickups = orders.filter(({ fulfillmentMethod }) => fulfillmentMethod === "PICKUP");
  const ready = pickups.filter(({ status }) => status === "READY");
  // Somebody at the desk may ask for an order that is not packed yet, or was collected already.
  const shown = search.trim() ? pickups.filter((order) => matches(order, search)) : ready;
  const open = pickups.find(({ id }) => id === openId);
  const markHandedOver = useFocusAfterHandover(open?.id, () => (phone ? headingRef : searchRef).current?.focus());
  const deliveries = realOrders(orders).filter(({ fulfillmentMethod, status }) => fulfillmentMethod === "DELIVERY" && (status === "READY" || status === "OUT_FOR_DELIVERY")).length;

  function money(order: AdminOrder) {
    if (order.status !== "READY") return <OrderStatusBadge status={order.status} />;
    const dueCents = orderDueCents(order);
    if (dueCents > 0) return <strong className="ui-order-due">{orderMoney(dueCents)}<span className="sr-only"> to collect</span></strong>;
    return phone && order.paymentStatus === "PAID" && !order.toReturnCents ? <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Paid</AdminBadge> : <OrderPayment order={order} />;
  }

  return <div className="ui-desk">
    <section className="ui-desk-list" aria-labelledby="ui-desk-title">
      <form className="ui-desk-search" role="search" onSubmit={(event) => { event.preventDefault(); if (shown[0]) onOpen(shown[0].id); }}>
        <label><Search aria-hidden="true" /><input ref={searchRef} type="search" autoComplete="off" aria-label="Find a pickup" placeholder={phone ? "Name, phone or number" : "Last digits of the phone number, name or reference"} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      </form>
      <h2 id="ui-desk-title" ref={headingRef} tabIndex={-1} className={phone ? undefined : "sr-only"}><span role="status">{search.trim() ? `Found, ${shown.length}` : `Ready to hand over, ${realOrders(ready).length}`}</span></h2>
      {shown.length > 0 ? <ul>{shown.map((order) => <li key={order.id}><button type="button" aria-current={order.id === openId || undefined} onClick={() => onOpen(order.id)}>
        <span><strong>{order.customerName}</strong>{!phone && <small>{order.mobile ? formatPhone(order.mobile) : order.publicReference}</small>}</span>
        <OrderBerries order={order} products={products} />
        <span className="ui-desk-money">{money(order)}</span>
        <ChevronRight aria-hidden="true" />
      </button><TestOrderMark order={order} /><CancelRequestMark order={order} /><CustomerMessageLines order={order} /></li>)}</ul>
        : search.trim() ? <AdminListState icon={<SearchX aria-hidden="true" />} title="No pickup matches" text="Only today's pickups are searched here."><AdminButton onClick={() => { setSearch(""); searchRef.current?.focus(); }}>Clear search</AdminButton></AdminListState>
          : <AdminListState icon={<PackageCheck aria-hidden="true" />} title="Nothing waits for pickup" text="Orders come here when they are marked ready." />}
      <Link className="ui-desk-deliveries" href="/admin/orders?mode=DELIVERIES"><Truck aria-hidden="true" />Deliveries today<span>{deliveries}</span><ChevronRight aria-hidden="true" /></Link>
    </section>
    {open ? <HandoverPanel key={open.id} order={open} products={products} methods={methods} canTransition={canTransition} canRecordPayment={canRecordPayment} modal={phone} onSaving={(saving) => onSaving(open.id, saving)} onClose={() => onOpen("")} onDone={() => { markHandedOver(); onOpen(""); setSearch(""); }} />
      : !phone && shown.length > 0 && <aside className="ui-handover ui-handover-empty"><Hand aria-hidden="true" /><p>Choose the customer to take the payment and hand over.</p></aside>}
  </div>;
}
