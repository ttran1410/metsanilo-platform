"use client";

import { paymentText } from "@/domain/payment-method-names";
import type { PaymentMethod } from "@/domain/payment-methods";
import type { SentOrder } from "@/domain/orders";
import { formatPhone } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { byTime } from "../../_shop/order-words";
import { OwnPage } from "../../_shop/own-page";
import { capital, longDay, price, reservationWords, sizeText } from "../../_shop/reservation-words";

const line = (parts: Array<string | null | undefined>) => parts.filter(Boolean).join(", ");

type Props = {
  locale: Locale; receipt: SentOrder; /** In the language of the page; the receipt is in the one it was sent in. */ name?: string;
  quantity: number; packageMl: number; mobile: string; paymentMethods: PaymentMethod[];
  /** In the chat (#1210): smaller headings, and the link to the reservation's own page leaves the chat. */
  chat?: { leave: (event: { currentTarget: HTMLAnchorElement }) => void };
};

/** The number, what was reserved, its own page and what happens next. The same on the reservation page and in the chat. */
export function Receipt({ locale, receipt, name = receipt.productName, quantity, packageMl, mobile, paymentMethods, chat }: Props) {
  const t = reservationWords[locale];
  const Heading = chat ? "h4" : "h2";
  const { pickup, delivery } = receipt;
  const place = pickup ? line([pickup.name, pickup.address, byTime(pickup.time, locale)]) : line([delivery?.streetAddress, [delivery?.postalCode, delivery?.city].filter(Boolean).join(" ")]);
  return <>
    <section className="sato-receipt" aria-label={t.reference}>
      <p>{t.reference}</p>
      <strong className="sato-number">{receipt.publicReference}</strong>
      <p>{t.keepNumber}</p>
      <p className="sato-receipt-line"><span>{name}, {sizeText({ volumeMl: packageMl }, quantity, locale)}</span><strong>{price(receipt.itemSubtotalCents, locale)}</strong></p>
    </section>
    {receipt.linkPath && <OwnPage locale={locale} path={receipt.linkPath} heading={Heading} id={chat ? `own-page-${receipt.publicReference}` : undefined} onOpen={chat?.leave} styles={{ main: "sato-own-page", button: "sato-button", second: "sato-button sato-quiet", status: "sato-fine" }} />}
    <Heading>{t.nextTitle}</Heading>
    <ol>
      <li><strong>{t.weContact}</strong><p>{t.confirmTo(formatPhone(mobile))}</p></li>
      <li><strong>{pickup ? t.youCollect : t.weBring}</strong><p>{capital(longDay(receipt.fulfillmentDate, locale))}, {place}.{pickup ? pickup.instructions && ` ${pickup.instructions}` : ` ${t.deliveryAgreed}`}</p></li>
      <li><strong>{t.howToPay}</strong><p>{price(receipt.itemSubtotalCents, locale)}{!pickup && `, ${t.withoutDelivery}`}. {paymentText(paymentMethods, locale)}</p></li>
    </ol>
  </>;
}
