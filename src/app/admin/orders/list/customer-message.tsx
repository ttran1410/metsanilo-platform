"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquareText } from "lucide-react";
import { AdminButton, AdminTooltip } from "../../ui/admin-controls";
import type { AdminOrder } from "../types/admin-order";
import "./customer-message.css";

/** Always these words, so nobody takes it for a staff note (#1156). */
export const CUSTOMER_MESSAGE = "Message from the customer";

/** What the customer wrote with the reservation. A past order keeps the reason staff gave in the same field. */
export const customerMessage = ({ notes, historicalEntry }: Pick<AdminOrder, "notes" | "historicalEntry">) => historicalEntry ? null : notes?.trim() || null;

/** Behind the customer's name in the Orders list. A phone has no hover, so there the mark says it in words. */
export function CustomerMessageMark({ order, phone = false }: { order: AdminOrder; phone?: boolean }) {
  if (!customerMessage(order)) return null;
  if (phone) return <span className="ui-message-mark"><MessageSquareText aria-hidden="true" />Message<span className="sr-only"> from the customer</span></span>;
  return <AdminTooltip text={CUSTOMER_MESSAGE} namesControl><span className="ui-message-mark" role="img" aria-label={CUSTOMER_MESSAGE} tabIndex={0}><MessageSquareText aria-hidden="true" /></span></AdminTooltip>;
}

/** On a card of the packing board, the pickup desk and Deliveries: two lines, and the rest on request. */
export function CustomerMessageLines({ order }: { order: AdminOrder }) {
  const message = customerMessage(order);
  const textRef = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const text = textRef.current;
    // Open, the text always fits, so it stays known as long.
    if (!text || open) return;
    const observer = new ResizeObserver(() => setLong(text.scrollHeight > text.clientHeight));
    observer.observe(text);
    return () => observer.disconnect();
  }, [message, open]);
  if (!message) return null;
  return (
    <div className="ui-message-lines">
      <MessageSquareText aria-hidden="true" />
      <div>
        <p ref={textRef} className="ui-message-text" data-short={!open || undefined}><span className="sr-only">{CUSTOMER_MESSAGE}: </span>{message}</p>
        {long && <AdminButton kind="quiet" size="small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}<span className="sr-only"> of the message from {order.customerName}</span></AdminButton>}
      </div>
    </div>
  );
}
