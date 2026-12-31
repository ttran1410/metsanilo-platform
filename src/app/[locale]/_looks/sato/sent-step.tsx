"use client";

import Link from "next/link";
import { reservationWords } from "../../_shop/reservation-words";
import { ContactCard } from "./contact";
import { Receipt } from "./receipt";
import type { StepProps } from "./reservation";

/** After sending. */
export function SentStep({ setup, steps }: StepProps) {
  const { locale, products, contact, paymentMethods } = setup;
  const t = reservationWords[locale];
  if (!steps.sent) return null;
  const { receipt, productId, quantity, packageMl, mobile } = steps.sent;
  return <main className="sato-width sato-step sato-sent">
    <h1 tabIndex={-1}>{t.sentTitle}</h1>
    <Receipt locale={locale} receipt={receipt} name={products.find(({ id }) => id === productId)?.name} quantity={quantity} packageMl={packageMl} mobile={mobile} paymentMethods={paymentMethods} />
    <Link className="sato-button sato-quiet" href={`/${locale}#catalog`} prefetch={false}>{t.again}</Link>
    <ContactCard locale={locale} contact={contact} about="questions" />
  </main>;
}
