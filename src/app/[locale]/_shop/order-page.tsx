"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { paymentText } from "@/domain/payment-method-names";
import { mapLink } from "@/lib/map-link";
import { CancelRequest } from "./cancel-request";
import { ContactLinks } from "./contact-links";
import type { OrderPageData } from "./load";
import { latest, orderDay, orderHeading, orderWords, stepName, stepTime, type OpenOrder } from "./order-words";
import { price, reservationWords, sizeText } from "./reservation-words";
import { ReviewForm, type LinkClosed, type ReviewFormStyles } from "./review-form";

/** The class names of a look for the page of an order. */
export type OrderParts = Record<"main" | "lead" | "steps" | "facts" | "number" | "contact" | "contactButtons" | "button" | "mainButton" | "note" | "ask" | "yes" | "refusal", string> & { form: ReviewFormStyles };

/**
 * The page behind the private link of an order (#1218), shared by every look: the review form after the handover, and
 * how the order is doing before it. A link can be passed on, so it shows only what `OrderLinkPage` has.
 */
export function OrderPage({ locale, shop, today, country, order: loaded, paymentMethods, canReserve, linkToken, parts }: OrderPageData & { parts: OrderParts }) {
  const [closed, setClosed] = useState<LinkClosed | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!closed) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [closed]);
  /** After the customer asked to cancel, the page is read again, and the focus goes to what it says then. */
  const asked = useRef(false);
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    window.scrollTo({ top: 0, behavior: "instant" });
    (note.current ?? heading.current)?.focus({ preventScroll: true });
  }, [loaded]);

  const t = orderWords[locale];
  const r = reservationWords[locale];
  const order = closed === "ENDED" || closed === "NOT_FOUND" ? { state: closed } : closed && loaded.state === "OPEN" ? { ...loaded, review: closed } : loaded;
  const { title, text, byEmail } = orderHeading(order, locale, today, canReserve);
  const { contactPhone: phone, contactEmail: email } = shop;
  const lead = phone || !email ? text : byEmail ?? text;
  const berries = ({ productName, volumeMl, quantity }: OpenOrder) => `${productName[locale]}, ${sizeText({ volumeMl: volumeMl / quantity }, quantity, locale)}`;
  const fact = (name: string, value: ReactNode, ...more: ReactNode[]) => <div><dt>{name}</dt><dd>{value}</dd>{more.map((line, index) => line && <dd key={index}><small>{line}</small></dd>)}</div>;
  const coming = order.state === "OPEN" ? order.coming : null;
  const reach = phone ? t.reach.phone : email ? t.reach.email : null;
  const over = order.state === "OPEN" && (order.stage === "CANCELLED" || order.stage === "NOT_PICKED_UP");

  function priceLines({ fulfillmentMethod }: OpenOrder, { deliveryFeeCents: fee, payment }: NonNullable<OpenOrder["coming"]>) {
    return [
      fulfillmentMethod === "DELIVERY" && (fee === null ? t.feeLater : fee ? t.feeIncluded(price(fee, locale)) : t.freeDelivery),
      payment.state === "PAID" ? t.paid : payment.state === "PART" && t.left(price(payment.leftCents, locale)),
      (payment.state === "OPEN" || payment.state === "PART") && paymentText(paymentMethods, locale),
    ];
  }

  return <div className={parts.main}>
    {coming && <KeepFresh />}
    <h1 ref={heading} tabIndex={-1}>{title}</h1>
    {order.state === "OPEN" && coming?.cancel === "ASKED"
      ? <div ref={note} tabIndex={-1} className={parts.note}><strong>{t.cancelAsked}</strong><p>{[t.cancelAskedText[order.fulfillmentMethod], t.untilCancelled, reach && t.afterAll[order.fulfillmentMethod](reach)].filter(Boolean).join(" ")}</p></div>
      : lead && <p className={parts.lead}>{lead}</p>}
    {order.state === "OPEN" && coming && <ol className={parts.steps} aria-label={t.steps}>
      {coming.steps.map(({ stage, done, at }, index) => <li key={stage} data-done={done || undefined} aria-current={done && !coming.steps[index + 1]?.done ? "step" : undefined}>
        <span>{stepName(stage, order, locale)}{done && <span className="sr-only">, {t.done}</span>}</span>{at && <span>{stepTime(at, locale)}</span>}
      </li>)}
    </ol>}
    {order.state === "OPEN" && <section className={parts.facts} aria-label={t.order}>
      {order.review === "FORM"
        ? <><p><strong>{berries(order)}</strong></p><p>{orderDay(order, locale, today)}</p><p>{t.verified}</p></>
        : <dl>
          {fact(t.berries, berries(order))}
          {fact(t.day, orderDay(order, locale, today), latest(order, locale))}
          {coming && (coming.pickup
            ? fact(t.place, coming.pickup.name[locale], coming.pickup.address, coming.pickup.instructions[locale], coming.pickup.address && <a href={mapLink(coming.pickup.address)} target="_blank" rel="noreferrer">{t.map}<span className="sr-only"> ({t.newTab})</span></a>)
            : fact(t.place, t.home, t.yourAddress))}
          {coming && fact(t.price, price(coming.totalCents ?? coming.itemsCents, locale), ...priceLines(order, coming))}
          {fact(r.reference, <span className={parts.number}>{order.publicReference}</span>)}
        </dl>}
    </section>}
    {order.state === "OPEN" && order.review === "FORM" && linkToken && <ReviewForm locale={locale} country={country} styles={parts.form} link={{ token: linkToken, shortName: order.shortName, onClosed: setClosed }} onSent={() => setClosed("SENT")} />}
    {over && canReserve && <Link className={parts.mainButton} href={`/${locale}/reserve`} prefetch={false}>{t.reserveAgain}</Link>}
    {order.state === "OPEN" && coming?.cancel === "CAN_ASK" && linkToken && <>
      <p className={parts.lead}>{t.tellUs[order.fulfillmentMethod]}</p>
      <CancelRequest locale={locale} method={order.fulfillmentMethod} linkToken={linkToken} changeDay={reach && t.changeDay(reach)} parts={parts} onAnswered={() => { asked.current = true; }} />
      {reach && <p className={parts.lead}>{t.changeDay(reach)}</p>}
    </>}
    {(phone || email) && <section className={parts.contact}>
      <h2>{phone ? r.questions : r.questionsEmail}</h2>
      <ContactLinks locale={locale} phone={phone} email={email} list={parts.contactButtons} first={parts.button} other={parts.button} />
    </section>}
  </div>;
}

/** People leave the page open on their phone, so it loads again when they come back to it, until the berries are handed over (owner, 31 December 2026). */
function KeepFresh() {
  const { refresh } = useRouter();
  useEffect(() => {
    // Without a connection Next.js would leave the page for the browser's error page.
    const cameBack = () => { if (document.visibilityState === "visible" && navigator.onLine) refresh(); };
    document.addEventListener("visibilitychange", cameBack);
    return () => document.removeEventListener("visibilitychange", cameBack);
  }, [refresh]);
  return null;
}
