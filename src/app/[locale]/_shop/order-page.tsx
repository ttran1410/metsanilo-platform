"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatPhone, phoneDigits } from "@/domain/phone-number";
import type { OrderPageData } from "./load";
import { orderDay, orderHeading, orderWords, type OpenOrder } from "./order-words";
import { reservationWords, sizeText } from "./reservation-words";
import { ReviewForm, type LinkClosed, type ReviewFormStyles } from "./review-form";

/** The class names of a look for the page of an order. */
export type OrderParts = Record<"main" | "lead" | "facts" | "number" | "contact" | "contactButtons" | "button", string> & { form: ReviewFormStyles };

/**
 * The page behind the private link of an order (#1218), shared by every look: the review form after the handover, and
 * how the order is doing before it. A link can be passed on, so it shows only what `OrderLinkPage` has.
 */
export function OrderPage({ locale, shop, today, country, order: loaded, linkToken, parts }: OrderPageData & { parts: OrderParts }) {
  const [closed, setClosed] = useState<LinkClosed | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!closed) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [closed]);

  const t = orderWords[locale];
  const r = reservationWords[locale];
  const order = closed === "ENDED" || closed === "NOT_FOUND" ? { state: closed } : closed && loaded.state === "OPEN" ? { ...loaded, review: closed } : loaded;
  const { title, text, byEmail } = orderHeading(order, locale);
  const { contactPhone: phone, contactEmail: email } = shop;
  const lead = phone || !email ? text : byEmail ?? text;
  const berries = ({ productName, volumeMl, quantity }: OpenOrder) => `${productName[locale]}, ${sizeText({ volumeMl: volumeMl / quantity }, quantity, locale)}`;
  const fact = (name: string, value: ReactNode) => <div><dt>{name}</dt><dd>{value}</dd></div>;

  return <div className={parts.main}>
    <h1 ref={heading} tabIndex={-1}>{title}</h1>
    {lead && <p className={parts.lead}>{lead}</p>}
    {order.state === "OPEN" && <section className={parts.facts} aria-label={t.order}>
      {order.review === "FORM"
        ? <><p><strong>{berries(order)}</strong></p><p>{orderDay(order, locale, today)}</p><p>{t.verified}</p></>
        : <dl>
          {fact(t.berries, berries(order))}
          {fact(t.day, orderDay(order, locale, today))}
          {fact(r.reference, <span className={parts.number}>{order.publicReference}</span>)}
        </dl>}
    </section>}
    {order.state === "OPEN" && order.review === "FORM" && linkToken && <ReviewForm locale={locale} country={country} styles={parts.form} link={{ token: linkToken, shortName: order.shortName, onClosed: setClosed }} onSent={() => setClosed("SENT")} />}
    {(phone || email) && <section className={parts.contact}>
      <h2>{phone ? r.questions : r.questionsEmail}</h2>
      <div className={parts.contactButtons}>{phone
        ? <>
          <a className={parts.button} href={`tel:${phone}`}>{r.call} <span>{formatPhone(phone)}</span></a>
          <a className={parts.button} href={`sms:${phone}`}>{r.text}</a>
          <a className={parts.button} href={`https://wa.me/${phoneDigits(phone)}`} target="_blank" rel="noreferrer">WhatsApp</a>
        </>
        : <a className={parts.button} href={`mailto:${email}`}>{r.email1}</a>}</div>
    </section>}
  </div>;
}
