"use client";

import { useId } from "react";
import { Printer } from "lucide-react";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { formatPhone } from "@/domain/phone-number";
import { useAdminDialogFocus } from "../../presentation";
import { AdminButton } from "../../ui/admin-controls";
import type { AdminOrder } from "../types/admin-order";
import { CUSTOMER_MESSAGE, customerMessage } from "./customer-message";
import { orderAddress, orderCount, orderPackages, ordersLitres, paperDay, realOrders } from "./order-presentation";
import "./order-boards.css";

function groupBy(orders: AdminOrder[], name: (order: AdminOrder) => string) {
  const groups = new Map<string, AdminOrder[]>();
  for (const order of orders) groups.set(name(order), [...(groups.get(name(order)) ?? []), order]);
  return [...groups];
}
/** Where the order is collected, as saved with the order. */
const place = (order: AdminOrder) => order.fulfillmentMethod === "DELIVERY" ? "Delivery" : ["Pickup", [order.pickupName, order.pickupAddress].filter(Boolean).join(", ")].filter(Boolean).join(": ");

export function BatchPackingSlip({ orders, date, onClose }: {
  orders: AdminOrder[];
  /** Empty for orders of several days. */
  date: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useAdminDialogFocus<HTMLElement>(true, onClose);
  const open = orders.filter((order) => (!date || order.fulfillmentDate === date) && !isClosedOrderStatus(order.status));
  // Two berries can come in packages with the same name.
  const counted = realOrders(open);
  const totals = groupBy(counted, (order) => `${order.productNameEn}, ${order.packageLabelEn}`);
  const places = groupBy(open, place).sort(([a], [b]) => Number(a === "Delivery") - Number(b === "Delivery"));
  return <div className="ui-dialog-backdrop ui-slip-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="ui-dialog ui-slip" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      {/* The keyboard scrolls only what has the focus, and nothing in the list takes it. */}
      <div className="ui-dialog-body" {...(open.length > 0 && { role: "region", "aria-labelledby": titleId, tabIndex: 0 })}>
        <h2 id={titleId}>Packing slip, {date ? paperDay(date) : "several days"}</h2>
        {open.length === 0 ? <p><strong>Nothing left to pack.</strong> Handed-over, refunded and cancelled orders are left out.</p> : <>
          <p>{orderCount(counted)}, {ordersLitres(counted)}{counted.length < open.length && ". Orders with the word TEST are not real. Do not pack them."}</p>
          <table><caption>Packages</caption><thead><tr><th scope="col">Berry and package</th><th scope="col">Number</th><th scope="col">Litres</th></tr></thead>
            <tbody>{totals.map(([name, group]) => <tr key={name}><td>{name}</td><td>{group.reduce((sum, { quantity }) => sum + quantity, 0)}</td><td>{ordersLitres(group)}</td></tr>)}</tbody></table>
          {places.map(([name, group]) => <table key={name}><caption>{name} <span>{orderCount(realOrders(group))}, {ordersLitres(realOrders(group))}</span></caption>
            <thead><tr><th scope="col"><span className="sr-only">Packed</span></th><th scope="col">Customer</th><th scope="col">Berries</th></tr></thead>
            <tbody>{group.map((order) => <tr key={order.id}>
              <td><i aria-hidden="true" /></td>
              <td><strong>{order.isTest && "TEST, "}{order.customerName}</strong><small>{[order.publicReference, order.mobile && formatPhone(order.mobile), order.fulfillmentMethod === "DELIVERY" && orderAddress(order), !date && paperDay(order.fulfillmentDate)].filter(Boolean).join(" · ")}</small>{customerMessage(order) && <p className="ui-message-text">{CUSTOMER_MESSAGE}: {customerMessage(order)}</p>}</td>
              <td><strong>{order.productNameEn}</strong><small>{orderPackages(order)}</small></td>
            </tr>)}</tbody></table>)}
        </>}
      </div>
      <div className="ui-dialog-actions"><AdminButton onClick={onClose}>Close</AdminButton>{open.length > 0 && <AdminButton kind="main" icon={<Printer aria-hidden="true" />} onClick={() => window.print()}>Print</AdminButton>}</div>
    </section>
  </div>;
}
