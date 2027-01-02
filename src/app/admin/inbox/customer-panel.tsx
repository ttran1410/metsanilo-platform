"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, TriangleAlert, X } from "lucide-react";
import { formatPhone } from "@/domain/phone-number";
import { ContactButtons } from "../customers/customer-presentation";
import { AdminButton, AdminButtonLink, AdminIconButton } from "../ui/admin-controls";
import { shownName, type Me } from "./inbox-presentation";
import type { ConversationDetail, InboxFailure } from "./inbox-requests";
import { WhoIsWriting } from "./who-is-writing";

/** A name with its number, and the ways to reach it. They only open the phone: a call is written down in the writing box. */
function Person({ name, phone, label, buttons = true }: { name: string; phone: string | null; label?: string; buttons?: boolean }) {
  return <div>{label && <small>{label}</small>}<strong>{name}</strong><div className="ui-customer-contact"><p>{phone ? formatPhone(phone) : "No phone number"}</p>{buttons && <ContactButtons customer={{ name, mobile: phone }} />}</div></div>;
}

/** Who writes, their orders and who has the conversation. Beside the conversation on a wide screen, over it on a tablet, and the whole page on a phone. */
export function CustomerPanel({ detail, me, orders, waiting, canReply, phone, covering, busy, onTake, onGive, onUnread, onLater, onBringBack, onReload, failure, onFailure, onBlock, onDelete, onClose }: {
  detail: ConversationDetail; me: Me; /** `ConversationOrders`, for a reader of orders. */ orders: ReactNode; /** `WaitingCard`, for a reader of the waiting list. */ waiting: ReactNode; canReply: boolean; phone: boolean;
  /** Opened over the conversation, so it can be closed. */
  covering: boolean;
  busy: string | null; onTake: () => void; /** To a colleague, by their ID. */ onGive: (userId: string) => void; onUnread: () => void;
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
  const { contact, customer, assignee } = detail;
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
        {(!customer || otherName) && <Person name={shownName(contact.name)} phone={contact.phone} />}
        {customer === null && <p>{status === "SUGGESTED" ? "Several saved customers have this number, so nobody is linked." : "Not linked to a saved customer."}</p>}
        {customer && <>
          {!checked && !detail.madeHere && !asks && <p className="ui-inbox-unchecked"><TriangleAlert aria-hidden="true" />Nobody has checked that this is the customer</p>}
          {/* The same number has its buttons once, beside the name the visitor typed. */}
          <Person name={customer.name} phone={customer.phone} label={otherName ? "Saved customer" : undefined} buttons={!otherName || customer.phone !== contact.phone} />
          {customer.note && <p className="ui-customer-note-text">{customer.note}</p>}
          <AdminButtonLink href={`/admin/customers/${encodeURIComponent(customer.id)}`}>Open profile</AdminButtonLink>
        </>}
        <WhoIsWriting key={detail.id} detail={detail} canReply={canReply} onFailure={onFailure} onReload={onReload} />
      </section>
      {orders}
      {waiting}
      <section aria-labelledby="ui-inbox-this">
        <h3 id="ui-inbox-this">This conversation</h3>
        <p>{!assignee ? "Nobody has taken it yet" : `With ${assignee.id === me.id ? "you" : assignee.name}`}</p>
        <div className="ui-inbox-steps">
          {canReply && assignee?.id !== me.id && <AdminButton saving={busy === "assign"} onClick={onTake}>Take it</AdminButton>}
          {canReply && assignee?.id === me.id && detail.colleagues?.map((person) => <AdminButton key={person.id} saving={busy === "assign"} onClick={() => onGive(person.id)}>Give to {person.name}</AdminButton>)}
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
