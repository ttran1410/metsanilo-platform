"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import type { PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { focusFirstCustomerFieldError } from "./customer-form-validation";
import { emptyReview, reviewPayload, validateReview, type ReviewField, type ReviewValues } from "./review-form-validation";
import { reviewWords } from "./review-words";

/** The class names of a look for the parts of the form. */
export type ReviewFormStyles = Record<"form" | "rating" | "field" | "wrongField" | "label" | "help" | "error" | "fixedName" | "check" | "permission" | "button" | "refusal" | "privacy", string>;

/** What was typed, for Back and for the same page in the other language. Only in this tab, and until it is sent or the page is loaded again. The shop's own form and the form of each order have their own. */
const kept = new Map<string, ReviewValues>();
export const forgetReviewForTests = () => kept.clear();

/** Why the form of a private link closed: the review was sent already, or the link or the form is not there any more. */
export type LinkClosed = "SENT" | "HIDDEN" | "NOT_YET" | "ENDED" | "NOT_FOUND";
const CLOSED: Record<string, LinkClosed> = { ORDER_LINK_REVIEW_SENT: "SENT", REVIEWS_HIDDEN: "HIDDEN", ORDER_NOT_HANDED_OVER: "NOT_YET", ORDER_LINK_ENDED: "ENDED", ORDER_LINK_NOT_FOUND: "NOT_FOUND" };

/** The form on the page of an order (#1218). The order says who bought, so there is no field for that, and the name is filled in. */
export type ReviewLink = { token: string; shortName: string; onClosed: (why: LinkClosed) => void };

/** The review form of every new look (#1143). The look gives the styles and says what comes after sending. */
export function ReviewForm({ locale, country, styles, link, onSent }: { locale: Locale; country: PhoneCountry; styles: ReviewFormStyles; link?: ReviewLink; onSent: () => void }) {
  const t = reviewWords[locale];
  const form = link?.token ?? "";
  const [values, setValues] = useState(() => kept.get(form) ?? { ...emptyReview, name: link?.shortName ?? "" });
  const [errors, setErrors] = useState<Partial<Record<ReviewField, string>>>({});
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(false);
  const busy = useRef(false);
  useEffect(() => { kept.set(form, values); }, [form, values]);

  function change<Name extends keyof ReviewValues>(name: Name, value: ReviewValues[Name]) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name === "withoutName" ? "name" : name]: undefined }));
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    setRefused(false);
    const wrong = validateReview(values, locale, country);
    setErrors(wrong);
    if (Object.keys(wrong).length > 0) return focusFirstCustomerFieldError(event.currentTarget, wrong);
    busy.current = true;
    setSending(true);
    const sent = await fetch("/api/public/reviews", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...reviewPayload(values, locale, country), linkToken: link?.token }) }).then(async (response) => response.ok || closedBy(await response.json().catch(() => null)), () => false);
    busy.current = false;
    setSending(false);
    const closed = link && typeof sent === "string" ? sent : undefined;
    if (sent !== true && !closed) return setRefused(true);
    kept.delete(form);
    if (closed) link!.onClosed(closed);
    else onSent();
  }

  const id = (name: ReviewField, part?: "help" | "also" | "error") => `review-${name}${part ? `-${part}` : ""}`;
  const described = (name: ReviewField, ...help: ("help" | "also")[]) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": [errors[name] && id(name, "error"), ...help.map((part) => id(name, part))].filter(Boolean).join(" ") || undefined,
  });
  const error = (name: ReviewField) => errors[name] && <p id={id(name, "error")} className={styles.error}>{errors[name]}</p>;
  const field = (name: ReviewField, label: ReactNode, help: string | undefined, control: ReactNode) => <div className={`${styles.field}${errors[name] ? ` ${styles.wrongField}` : ""}`} data-field={name}>
    <label htmlFor={id(name)} className={styles.label}>{label}</label>
    {help && <p id={id(name, "help")} className={styles.help}>{help}</p>}
    {error(name)}
    {control}
  </div>;

  // "post": a press before the page is ready must not put a name and a phone number in the address.
  return <form method="post" className={styles.form} onSubmit={(event) => void send(event)} noValidate>
    <fieldset role="radiogroup" className={`${styles.rating}${errors.rating ? ` ${styles.wrongField}` : ""}`} data-field="rating" aria-required {...described("rating")}>
      <legend className={styles.label}>{t.rating}</legend>
      {error("rating")}
      {[5, 4, 3, 2, 1].map((rating) => <label key={rating}><input type="radio" name="rating" value={rating} checked={values.rating === rating} onChange={() => change("rating", rating)} /><strong>{rating}</strong> {t.ratings[rating - 1]}</label>)}
    </fieldset>
    {field("text", t.text, undefined, <textarea id={id("text")} name="text" rows={4} maxLength={2000} required value={values.text} onChange={(event) => change("text", event.target.value)} {...described("text")} />)}
    {/* Read aloud when the name field and the fixed name change places. */}
    <div aria-live="polite">{values.withoutName
      ? <div className={styles.field}><p className={styles.label}>{t.name}</p><p className={styles.help}>{t.nameHidden}</p><p className={styles.fixedName}>{t.anonymous}</p></div>
      : field("name", t.name, link ? t.nameChange : t.nameExample, <input id={id("name")} name="name" autoComplete="off" maxLength={80} required value={values.name} onChange={(event) => change("name", event.target.value)} {...described("name", "help")} />)}</div>
    <label className={styles.check}><input type="checkbox" name="withoutName" checked={values.withoutName} onChange={(event) => change("withoutName", event.target.checked)} /><span>{t.noName}</span></label>
    {!link && field("contact", <>{t.contact} <span>{t.optional}</span></>, t.contactHelp, <>
      <input id={id("contact")} name="contact" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} value={values.contact} onChange={(event) => change("contact", event.target.value)} {...described("contact", "help", "also")} />
      <p id={id("contact", "also")} className={styles.help}>{t.contactAlso}</p>
    </>)}
    <p id="review-permission" className={styles.permission}>{t.permission}</p>
    <div role="alert">{refused && <div className={styles.refusal}><strong>{t.notSent}</strong><p>{t.notSentText}</p></div>}</div>
    <button type="submit" className={styles.button} aria-disabled={sending || undefined} aria-describedby="review-permission">{sending ? t.sending : t.send}</button>
    <p className={styles.privacy}><Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"} prefetch={false}>{t.privacy}</Link></p>
  </form>;
}

const closedBy = (body: unknown) => typeof body === "object" && body !== null && "code" in body && typeof body.code === "string" && Object.hasOwn(CLOSED, body.code) && CLOSED[body.code];
