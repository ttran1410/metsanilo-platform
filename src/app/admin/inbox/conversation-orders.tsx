"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Link2, Plus, Unlink } from "lucide-react";
import { orderDay, orderLitres, orderStatusLabel } from "../orders/list/order-presentation";
import { AdminRequestError } from "../shared/admin-response";
import { AdminButton, AdminButtonLink, AdminField, AdminIconButton } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { inboxFailure, linkOrder, loadOrdersToLink, type ConversationDetail, type InboxFailure, type OrderToLink } from "./inbox-requests";

type Order = Omit<OrderToLink, "customerName">;

const OrderWords = ({ order }: { order: Order }) => <>
  <strong>{order.publicReference}</strong>
  <span>{order.productName} {orderLitres(order.volumeMl)}, {orderStatusLabel(order.status).toLowerCase()}</span>
  <span>{order.fulfillmentMethod === "DELIVERY" ? "Delivery" : "Pickup"}, {orderDay(order.fulfillmentDate)}</span>
</>;

/** The orders linked to this conversation, then the customer's other open ones (#1204). */
export function ConversationOrders({ detail, canCreate, onLink, onUnlink }: { detail: ConversationDetail; /** `orders.create`, and the person may answer here. */ canCreate: boolean; /** Left out when the person may not change links. */ onLink?: () => void; onUnlink?: (order: Order) => void }) {
  const { linkedOrders = [], openOrders = [], customer } = detail;
  const others = openOrders.filter(({ id }) => !linkedOrders.some((linked) => linked.id === id));
  return <section aria-labelledby="ui-inbox-orders">
    <h3 id="ui-inbox-orders">Orders</h3>
    {linkedOrders.length + others.length ? <ul>
      {linkedOrders.map((order) => <li key={order.id} data-linked="">
        <Link href={`/admin/orders/${encodeURIComponent(order.id)}`}><OrderWords order={order} /><span className="ui-inbox-linked"><Link2 aria-hidden="true" />Linked to this conversation</span></Link>
        {onUnlink && <AdminIconButton kind="quiet" size="small" label={`Unlink ${order.publicReference}`} icon={<Unlink aria-hidden="true" />} onClick={() => onUnlink(order)} />}
      </li>)}
      {others.map((order) => <li key={order.id}><Link href={`/admin/orders/${encodeURIComponent(order.id)}`}><OrderWords order={order} /></Link></li>)}
    </ul> : <p>{customer ? "No open orders" : "No linked orders"}</p>}
    {(canCreate || onLink) && <div className="ui-inbox-steps">
      {canCreate && <AdminButtonLink icon={<Plus aria-hidden="true" />} href={`/admin/manual-orders?conversation=${encodeURIComponent(detail.id)}`}>New order</AdminButtonLink>}
      {onLink && <AdminButton icon={<Link2 aria-hidden="true" />} onClick={onLink}>Link an order</AdminButton>}
    </div>}
  </section>;
}

/** The orders with the visitor's number first, then a field for any other number. */
export function LinkOrderDialog({ conversationId, onLinked, onClose }: { conversationId: string; onLinked: () => void; onClose: () => void }) {
  const [orders, setOrders] = useState<OrderToLink[] | "failed" | null>(null);
  const [number, setNumber] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<InboxFailure | null>(null);
  useEffect(() => {
    let shown = true;
    void loadOrdersToLink(conversationId).then((found) => { if (shown) setOrders(found); }, () => { if (shown) setOrders("failed"); });
    return () => { shown = false; };
  }, [conversationId]);
  async function link(order: { orderId: string } | { publicReference: string }) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setError(undefined);
    try {
      const { publicReference } = await linkOrder(conversationId, order);
      showAdminToast(`${publicReference} is linked.`);
      onLinked();
    } catch (reason) {
      if (reason instanceof AdminRequestError && reason.fieldErrors?.publicReference === "NOT_FOUND") setError("No order has this number. Check it on the order.");
      else setFailure(inboxFailure(reason, "Not linked."));
      setBusy(false);
    }
  }
  return <AdminDialog title="Link an order" description="The order then shows here, and this conversation shows on the order. Nothing in the order changes." busy={busy} unsaved={false} onClose={onClose}
    onSubmit={() => { if (number.trim()) void link({ publicReference: number }); else setError("Write the order number."); }}
    actions={<AdminButton type="submit" kind="main" saving={busy}>Link</AdminButton>}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    {orders === "failed" ? <p role="alert">The orders with the same number did not load. You can still write an order number.</p>
      : orders === null ? <p role="status">Loading orders with the same number…</p>
        : orders.length > 0 && <div className="ui-inbox-ready" role="group" aria-label="Orders with the same phone number">{orders.map((order) => <button key={order.id} type="button" disabled={busy} onClick={() => void link({ orderId: order.id })}><OrderWords order={order} />{order.customerName && <span>{order.customerName}</span>}</button>)}</div>}
    <AdminField label={Array.isArray(orders) && orders.length > 0 ? "Another order number" : "Order number"} hint="For example R-1A2B3C4D5E." error={error}>{(control) => <input {...control} value={number} maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(event) => { setNumber(event.target.value); setError(undefined); }} />}</AdminField>
  </AdminDialog>;
}
