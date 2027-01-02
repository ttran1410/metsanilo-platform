"use client";

import { useRef } from "react";
import { ArrowLeft, MapPin, Phone, Truck } from "lucide-react";
import { mapLink } from "@/lib/map-link";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminListState } from "../../ui/admin-list";
import { CancelRequestMark } from "./cancel-request-mark";
import { CustomerMessageLines } from "./customer-message";
import { HandoverPanel } from "./handover-panel";
import type { BoardProps } from "./order-day-board";
import { nextStep, orderAddress, OrderPackages, OrderPayment, OrderStatusBadge, STEPS } from "./order-presentation";
import { useFocusAfterHandover, type HandoverProps } from "./pickup-desk";
import { TestOrderMark } from "./test-order-mark";

const ICON_LINK = "ui-button ui-button-second ui-button-large ui-button-icon";

/** For the driver, with one hand: one card per stop, what is on its way first. */
export function Deliveries({ orders, products, canTransition, canUpdate, onAsk, methods, canRecordPayment, openId, onOpen, onSaving }: BoardProps & HandoverProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const deliveries = orders.filter(({ fulfillmentMethod }) => fulfillmentMethod === "DELIVERY");
  const stops = [...deliveries.filter(({ status }) => status === "OUT_FOR_DELIVERY"), ...deliveries.filter(({ status }) => status === "READY")];
  const open = deliveries.find(({ id }) => id === openId);
  const markHandedOver = useFocusAfterHandover(open?.id, () => listRef.current?.focus());
  return <>
    <AdminButtonLink className="ui-board-back" kind="quiet" href="/admin/orders?mode=TERMINAL" icon={<ArrowLeft aria-hidden="true" />}>Pickup desk</AdminButtonLink>
    {stops.length === 0 && <AdminListState icon={<Truck aria-hidden="true" />} title="No deliveries waiting" text="Today's deliveries come here when they are marked ready." />}
    <ul className="ui-board-cards" ref={listRef} tabIndex={-1} aria-label="Deliveries today">{stops.map((order) => {
      const next = canTransition ? nextStep(order) : null;
      const address = orderAddress(order);
      return <li className="ui-board-card" key={order.id}>
        <div className="ui-board-line"><p><strong>{order.customerName}</strong><span>{address || <strong className="ui-order-due">Address missing</strong>}</span></p><OrderStatusBadge status={order.status} /></div>
        <TestOrderMark order={order} />
        <CancelRequestMark order={order} />
        <CustomerMessageLines order={order} />
        <div className="ui-board-line"><OrderPackages order={order} products={products} /><span><OrderPayment order={order} /></span></div>
        <div className="ui-board-actions">
          {order.mobile && <a className={ICON_LINK} href={`tel:${order.mobile}`} aria-label={`Call ${order.customerName}`} title="Call"><Phone aria-hidden="true" /></a>}
          {address && <a className={ICON_LINK} href={mapLink(address)} target="_blank" rel="noreferrer" aria-label={`Open map for ${order.customerName}`} title="Open map"><MapPin aria-hidden="true" /></a>}
          {next && "blocked" in next && (canUpdate ? <AdminButtonLink size="large" href={`/admin/orders/${order.id}`}>Set the fee</AdminButtonLink> : <span>{next.blocked}</span>)}
          {next && "step" in next && (next.step === "DELIVERED"
            ? <AdminButton kind="main" size="large" onClick={() => onOpen(order.id)}>{STEPS.DELIVERED.one}</AdminButton>
            : <AdminButton size="large" onClick={() => onAsk(order, next.step)}>{STEPS[next.step].one}</AdminButton>)}
        </div>
      </li>;
    })}</ul>
    {open && <HandoverPanel key={open.id} order={open} products={products} methods={methods} canTransition={canTransition} canRecordPayment={canRecordPayment} modal onSaving={(saving) => onSaving(open.id, saving)} onClose={() => onOpen("")} onDone={() => { markHandedOver(); onOpen(""); }} />}
  </>;
}
