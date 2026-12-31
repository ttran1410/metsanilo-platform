"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { ReviewForm, type ReviewFormStyles } from "../../_shop/review-form";
import { reviewWords } from "../../_shop/review-words";

const styles: ReviewFormStyles = {
  form: "sato-form", rating: "sato-field sato-rating", field: "sato-field", wrongField: "sato-field-wrong", label: "sato-field-name", help: "sato-field-help", error: "sato-error",
  fixedName: "sato-fixed-name", check: "sato-check", permission: "sato-permission", button: "sato-button", refusal: "sato-note sato-note-bad", privacy: "sato-legal",
};

export function WriteReview({ locale, country }: { locale: Locale; country: PhoneCountry }) {
  const t = reviewWords[locale];
  const [sent, setSent] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!sent) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [sent]);
  return <main className="sato-width sato-plain">
    <h1 ref={heading} tabIndex={-1}>{sent ? t.sentTitle : t.write}</h1>
    {sent
      ? <><p className="sato-lead">{t.sentText}</p><Link className="sato-button" href={`/${locale}`} prefetch={false}>{t.home}</Link></>
      : <ReviewForm locale={locale} country={country} styles={styles} onSent={() => setSent(true)} />}
  </main>;
}
