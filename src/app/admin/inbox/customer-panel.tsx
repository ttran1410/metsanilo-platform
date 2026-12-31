"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, TriangleAlert, X } from "lucide-react";
import { formatPhone } from "@/domain/phone-number";
import { orderDay, orderLitres, orderStatusLabel } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminIconButton } from "../ui/admin-controls";
import { shownName, type Me } from "./inbox-presentation";
import type { ConversationDetail, InboxFailure } from "./inbox-requests";
import { WhoIsWriting } from "./who-is-writing";

/** Who writes, their open orders and who has the conversation. Beside the conversation on a wide screen, over it on a tablet, and the whole page on a phone. */
export function CustomerPanel({ detail, me, canReply, phone, covering, busy, onTake, onUnread, onLater, onBringBack, onReload, failure, onFailure, onBlock, onDelete, onClose }: {
  detail: ConversationDetail; me: Me; canReply: boolean; phone: boolean;
  /** Opened over the conversation, so it can be closed. */
  covering: boolean;
  busy: string | null; onTake: () => void; onUnread: () => void;
  /** On a phone the header has no room for these two. */
  onLater?: () => void; onBringBack?: () => void; onReload: () => void;
  /** What did not work, while the panel covers the conversation. */
  failure: ReactNode; onFailure: (failure: InboxFailure | null) => void;
  /** Only for somebody who may block and delete. */
  onBlock?: () => void; onDelete?: () => void; onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!covering) return;
    // On a wide screen the panel has no close button to focus.
    panel.current?.querySelector<HTMLElement>("header button")?.focus();
  }, [covering]);
  const { contact, customer, assignee, openOrders } = detail;
  const { checked, status } = detail.customerLink;
  /** The question says it with its answers. */
  const asks = canReply && !!detail.question;
  const otherName = customer && detail.customerLink.nameFits === false;
  return <aside ref={panel} className="ui-inbox-customer" data-covering={covering || undefined} aria-label="Customer">
    <header>
      {phone && <AdminIconButton kind="quiet" label="Back to the conversation" icon={<ArrowLeft aria-hidden="true" />} onClick={onClose} />}
      <h2>Customer</h2>
      {!phone && <AdminIconButton className="ui-inbox-customer-close" kind="quiet" size="small" label="Close the customer" icon={<X aria-hidden="true" />} onClick={onClose} />}
    </header>
    <div className="ui-inbox-customer-body">
      {failure}
      <section aria-label="Contact">
        {(!customer || otherName) && <div><strong>{shownName(contact.name)}</strong><p>{contact.phone ? formatPhone(contact.phone) : "No phone number"}</p></div>}
        {customer === null && <p>{status === "SUGGESTED" ? "Several saved customers have this number, so nobody is linked." : "Not linked to a saved customer."}</p>}
        {customer && <>
          {!checked && !detail.madeHere && !asks && <p className="ui-inbox-unchecked"><TriangleAlert aria-hidden="true" />Nobody has checked that this is the customer</p>}
          <div>{otherName && <small>Saved customer</small>}<strong>{customer.name}</strong><p>{customer.phone ? formatPhone(customer.phone) : "No phone number"}</p></div>
          {customer.note && <p className="ui-customer-note-text">{customer.note}</p>}
          <AdminButtonLink href={`/admin/customers/${encodeURIComponent(customer.id)}`}>Open profile</AdminButtonLink>
        </>}
        <WhoIsWriting key={detail.id} detail={detail} canReply={canReply} onFailure={onFailure} onReload={onReload} />
      </section>
      {openOrders && <section aria-labelledby="ui-inbox-orders">
        <h3 id="ui-inbox-orders">Open orders</h3>
        {openOrders.length ? <ul>{openOrders.map((order) => <li key={order.id}><Link href={`/admin/orders/${encodeURIComponent(order.id)}`}>
          <strong>{order.publicReference}</strong>
          <span>{order.productName} {orderLitres(order.volumeMl)}, {orderStatusLabel(order.status).toLowerCase()}</span>
          <span>{order.fulfillmentMethod === "DELIVERY" ? "Delivery" : "Pickup"}, {orderDay(order.fulfillmentDate)}</span>
        </Link></li>)}</ul> : <p>No open orders</p>}
      </section>}
      <section aria-labelledby="ui-inbox-this">
        <h3 id="ui-inbox-this">This conversation</h3>
        <p>{!assignee ? "Nobody has taken it yet" : `With ${assignee.id === me.id ? "you" : assignee.name}`}</p>
        <div className="ui-inbox-steps">
          {canReply && assignee?.id !== me.id && <AdminButton saving={busy === "assign"} onClick={onTake}>Take it</AdminButton>}
          {onBringBack && <AdminButton saving={busy === "reopen"} onClick={onBringBack}>Bring back now</AdminButton>}
          {onLater && <AdminButton onClick={onLater}>Set for later</AdminButton>}
          {detail.waitingSince && <AdminButton onClick={onUnread}>Mark as unread</AdminButton>}
        </div>
      </section>
      {onBlock && onDelete && <section aria-labelledby="ui-inbox-problems">
        <h3 id="ui-inbox-problems">Problems</h3>
        <div className="ui-inbox-steps">
          <AdminButton saving={busy === "unblock"} onClick={onBlock}>{contact.blocked ? "Unblock" : "Block"}</AdminButton>
          <AdminButton onClick={onDelete}>Delete conversation</AdminButton>
        </div>
      </section>}
    </div>
  </aside>;
}
