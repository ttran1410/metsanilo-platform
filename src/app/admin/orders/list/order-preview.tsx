"use client";

import { MessageSquare, Phone } from "lucide-react";
import { formatPhone } from "@/domain/phone-number";
import { cameInBy } from "@/lib/order-sources";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminListPreview } from "../../ui/admin-list";
import { AdminNote } from "../../ui/admin-messages";
import type { AdminOrder } from "../types/admin-order";
import { CancelRequestMark } from "./cancel-request-mark";
import { CUSTOMER_MESSAGE, customerMessage } from "./customer-message";
import { nextStep, orderAddress, OrderBerries, orderDay, orderMethod, orderMoney, OrderPayment, OrderStatusBadge, orderTotal, STEPS, type ProductLabel, type Step } from "./order-presentation";
import { TestOrderMark } from "./test-order-mark";

export function OrderPreview({ order, products, sources, canTransition, saving, error, onStep, onClose }: {
  order: AdminOrder;
  products: ProductLabel[];
  /** The shop's own list, so that a source it added shows its name (#1430). */
  sources: Parameters<typeof cameInBy>[1];
  canTransition: boolean;
  saving: boolean;
  /** Why the last step was refused. */
  error: string;
  onStep: (step: Step) => void;
  onClose: () => void;
}) {
  const next = nextStep(order);
  const address = orderAddress(order);
  const message = customerMessage(order);
  return (
    <AdminListPreview id={order.id} title={order.publicReference} badge={<OrderStatusBadge status={order.status} />} onClose={onClose} actions={<>
      {canTransition && next && "step" in next && <AdminButton kind="main" saving={saving} onClick={() => onStep(next.step)}>{STEPS[next.step].one}</AdminButton>}
      <AdminButtonLink href={`/admin/orders/${order.id}`}>Open order</AdminButtonLink>
    </>}>
      {error && <AdminNote kind="blocking-error" title="Not changed." text={error} />}
      {canTransition && next && "blocked" in next && <AdminNote kind="blocking-warning" text={next.blocked} />}
      <TestOrderMark order={order} />
      <CancelRequestMark order={order} />
      <div className="ui-order-person">
        <p><strong>{order.customerName}</strong><br /><span>{order.mobile ? formatPhone(order.mobile) : "No phone number"}</span></p>
        {order.mobile && <>
          <a className="ui-button ui-button-second ui-button-medium ui-button-icon" href={`tel:${order.mobile}`} aria-label={`Call ${order.customerName}`} title="Call"><Phone aria-hidden="true" /></a>
          <a className="ui-button ui-button-second ui-button-medium ui-button-icon" href={`sms:${order.mobile}`} aria-label={`Send a message to ${order.customerName}`} title="Send a message"><MessageSquare aria-hidden="true" /></a>
        </>}
      </div>
      {message && <div><strong>{CUSTOMER_MESSAGE}</strong><p className="ui-message-text">{message}</p></div>}
      <dl>
        <div><dt>Berries</dt><dd><OrderBerries order={order} products={products} /></dd></div>
        <div><dt>Handover</dt><dd>{orderMethod(order)}, {orderDay(order.fulfillmentDate)}</dd></div>
        {order.fulfillmentMethod === "DELIVERY" && <div><dt>Address</dt><dd>{address || <strong className="ui-order-due">Missing</strong>}</dd></div>}
        <div><dt>Came through</dt><dd>{cameInBy(order, sources)}</dd></div>
        {order.archived && <div><dt>Archived</dt><dd>Yes</dd></div>}
      </dl>
      <dl className="ui-order-money">
        <div><dt>Berries</dt><dd>{orderMoney(order.itemSubtotalCents)}</dd></div>
        <div><dt>Delivery</dt><dd>{order.fulfillmentMethod === "PICKUP" ? orderMoney(0) : order.deliveryFeeCents === null ? "Not set" : orderMoney(order.deliveryFeeCents)}</dd></div>
        <div><dt>Total</dt><dd><strong>{orderTotal(order)}</strong></dd></div>
        {order.paymentStatus !== undefined && <div><dt>Payment</dt><dd><OrderPayment order={order} /></dd></div>}
      </dl>
    </AdminListPreview>
  );
}
