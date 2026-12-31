"use client";

import Link from "next/link";
import { formatPhone } from "@/domain/phone-number";
import { paymentText } from "@/domain/payment-method-names";
import { capital, longDay, price, reservationWords, sizeText } from "../../_shop/reservation-words";
import { OwnPage } from "../../_shop/own-page";
import { ContactCard } from "./contact";
import type { StepProps } from "./reservation";

const line = (parts: Array<string | null | undefined>) => parts.filter(Boolean).join(", ");

/** After sending. */
export function SentStep({ setup, steps }: StepProps) {
  const { locale, products, contact, paymentMethods } = setup;
  const t = reservationWords[locale];
  if (!steps.sent) return null;
  const { receipt, productId, quantity, packageMl, mobile } = steps.sent;
  const { pickup, delivery } = receipt;
  // The receipt is in the language it was sent in.
  const name = products.find(({ id }) => id === productId)?.name ?? receipt.productName;
  const place = pickup ? line([pickup.name, pickup.address, pickup.time]) : line([delivery?.streetAddress, [delivery?.postalCode, delivery?.city].filter(Boolean).join(" ")]);
  return <main className="sato-width sato-step sato-sent">
    <h1 tabIndex={-1}>{t.sentTitle}</h1>
    <section className="sato-receipt" aria-label={t.reference}>
      <p>{t.reference}</p>
      <strong className="sato-number">{receipt.publicReference}</strong>
      <p>{t.keepNumber}</p>
      <p className="sato-receipt-line"><span>{name}, {sizeText({ volumeMl: packageMl }, quantity, locale)}</span><strong>{price(receipt.itemSubtotalCents, locale)}</strong></p>
    </section>
    {receipt.linkPath && <OwnPage locale={locale} path={receipt.linkPath} styles={{ main: "sato-own-page", button: "sato-button", second: "sato-button sato-quiet", status: "sato-fine" }} />}
    <h2>{t.nextTitle}</h2>
    <ol>
      <li><strong>{t.weContact}</strong><p>{t.confirmTo(formatPhone(mobile))}</p></li>
      <li><strong>{pickup ? t.youCollect : t.weBring}</strong><p>{capital(longDay(receipt.fulfillmentDate, locale))}, {place}.{pickup ? pickup.instructions && ` ${pickup.instructions}` : ` ${t.deliveryAgreed}`}</p></li>
      <li><strong>{t.howToPay}</strong><p>{price(receipt.itemSubtotalCents, locale)}{!pickup && `, ${t.withoutDelivery}`}. {paymentText(paymentMethods, locale)}</p></li>
    </ol>
    <Link className="sato-button sato-quiet" href={`/${locale}#catalog`} prefetch={false}>{t.again}</Link>
    <ContactCard locale={locale} contact={contact} about="questions" />
  </main>;
}
