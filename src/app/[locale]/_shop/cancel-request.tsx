"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FulfillmentMethod } from "@/domain/order-transitions";
import type { Locale } from "@/lib/format";
import type { OrderParts } from "./order-page";
import { orderWords } from "./order-words";

/** "I can't come" or "I can't take the delivery" (#1221). It asks once more, and only asks: staff cancel or keep the order. */
export function CancelRequest({ locale, method, linkToken, changeDay, parts, onAnswered }: {
  locale: Locale; method: FulfillmentMethod; linkToken: string;
  /** That the day is changed by phone or message. Null for a shop without either. */
  changeDay: string | null;
  parts: OrderParts;
  /** The server answered, and the page is being read again. */
  onAnswered: () => void;
}) {
  const t = orderWords[locale];
  const { refresh } = useRouter();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState(false);
  const question = useRef<HTMLHeadingElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const busy = sending || refreshing;
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (open ? question : button).current?.focus();
  }, [open]);

  function show(next: boolean) {
    if (busy) return;
    moved.current = true;
    setFailed(false);
    setOpen(next);
  }

  async function send() {
    if (busy) return;
    setFailed(false);
    setSending(true);
    const status = await fetch("/api/public/orders/cancel-request", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ linkToken }) }).then((response) => response.status, () => 0);
    setSending(false);
    // Too late, or the link stopped: the page then shows where the order is.
    if (status !== 200 && status !== 404 && status !== 409 && status !== 410) return setFailed(true);
    onAnswered();
    startRefresh(refresh);
  }

  if (!open) return <>
    <button ref={button} type="button" className={parts.button} onClick={() => show(true)}>{t.askToCancel[method]}</button>
    {changeDay && <p className={parts.lead}>{changeDay}</p>}
  </>;
  return <section className={parts.ask} aria-labelledby="cancel-question">
    <h2 id="cancel-question" ref={question} tabIndex={-1}>{t.cancelQuestion}</h2>
    <p>{t.cancelText[method]} {t.untilCancelled}</p>
    {changeDay && <p>{changeDay}</p>}
    <div role="alert">{failed && <p className={parts.refusal}>{t.cancelNotSent}</p>}</div>
    <div className={parts.contactButtons}>
      <button type="button" className={parts.yes} aria-disabled={busy || undefined} onClick={() => void send()}>{busy ? t.cancelSending : t.cancelYes}</button>
      <button type="button" className={parts.button} aria-disabled={busy || undefined} onClick={() => show(false)}>{t.cancelNo}</button>
    </div>
  </section>;
}
