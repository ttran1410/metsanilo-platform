"use client";

import { PhoneField } from "@/app/phone-field";
import { formatPhone } from "@/domain/phone-number";
import Link from "next/link";
import { capital, longDay, reservationWords, sizeText } from "../../_shop/reservation-words";
import { waitingWords, wishDay } from "../../_shop/waiting-words";
import { ContactButtons, ContactCard, HelpLine, LegalLinks, Note } from "./contact";
import { Field } from "./details-step";
import type { StepProps } from "./reservation";

/** What is waited for: the berry, the size, and the day or any new day (#1209). */
function Wish({ name, packageMl, quantity, date, locale }: { name: string; packageMl: number; quantity: number; date: string | null; locale: StepProps["setup"]["locale"] }) {
  return <div className="sato-wish"><p><strong>{name}</strong>, {sizeText({ volumeMl: packageMl }, quantity, locale)}</p><p>{date ? capital(longDay(date, locale)) : waitingWords[locale].any}</p></div>;
}

/** The form of the waiting list for a full day (#1196) or for any new day (#1209). Not a reservation: a name and a number. */
export function WaitStep({ setup, steps }: StepProps) {
  const { locale, country, contact } = setup;
  const t = waitingWords[locale];
  const shared = reservationWords[locale];
  const { product, chosen, wait, typed, type, fieldErrors, waitProblem: problem, quantity, changedSize } = steps;
  if (!product || !chosen || !wait) return null;
  const described = (name: "customerName" | "mobile", help?: string) => ({
    id: name, name, "aria-invalid": fieldErrors[name] ? true : undefined,
    "aria-describedby": [fieldErrors[name] && `${name}-error`, help && `${name}-help`].filter(Boolean).join(" ") || undefined,
  });
  const stops = problem === "closed" || problem === "paused";
  return <>
    <aside className="sato-summary"><Wish name={product.name} packageMl={chosen.volumeMl} quantity={quantity} date={wait.date} locale={locale} /></aside>
    <form onSubmit={(event) => void steps.sendWait(event)} noValidate>
      <div className="sato-wait-problem" data-refusal tabIndex={-1} role="alert">{problem === "busy" ? <><Note bad title={t.busy} text={t.busyText} /><ContactButtons locale={locale} {...contact} main /></>
        : problem === "closed" ? <><Note bad title={t.closed} text={t.closedText} /><ContactButtons locale={locale} {...contact} main /></>
        : problem === "paused" ? <><Note bad title={shared.pausedTitle} text={t.pausedText} /><ContactButtons locale={locale} {...contact} main /></>
        : problem === "no answer" ? <Note bad title={t.noAnswer} text={t.noAnswerText} />
        : problem ? <Note bad title={t.other} text={t.otherText} />
        : changedSize && <Note bad title={changedSize.title} text={[changedSize.before, changedSize.next].filter(Boolean).join(" ")} />}</div>
      <Note title={t.notYet} text={wait.date ? t.notYetText : t.anyText} />
      {steps.asksBuckets && <fieldset className="sato-buckets">
        <legend>{t.howMany}</legend>
        <div className="sato-bucket-field">
          <button type="button" aria-label={shared.less} aria-disabled={quantity <= 1 || undefined} onClick={() => { if (quantity > 1) steps.setWaitBuckets(quantity - 1); }}>−</button>
          <output aria-live="polite">{shared.buckets(quantity)}</output>
          <button type="button" aria-label={shared.add} aria-disabled={quantity >= steps.mostWaited || undefined} onClick={() => { if (quantity < steps.mostWaited) steps.setWaitBuckets(quantity + 1); }}>+</button>
        </div>
      </fieldset>}
      <Field name="customerName" label={shared.name} error={fieldErrors.customerName}>
        <input {...described("customerName")} value={typed.customerName} onChange={(event) => type("customerName", event.target.value)} autoComplete="name" maxLength={120} required />
      </Field>
      <Field name="mobile" label={shared.mobile} help={t.phoneHelp} error={fieldErrors.mobile}>
        <PhoneField {...described("mobile", t.phoneHelp)} className="sato-phone-box" home={country} locale={locale} value={typed.mobile} onChange={(value) => type("mobile", value)} autoComplete="tel" maxLength={30} required />
      </Field>
      {!stops && <button type="submit" className="sato-button sato-next-step" aria-disabled={steps.sending || undefined}>{steps.sending ? shared.sending : problem === "no answer" || changedSize ? t.sendAgain : t.send}</button>}
      <p className="sato-fine">{wait.date ? t.small : t.anySmall}</p>
      <p className="sato-fine">{t.limit}</p>
      <p className="sato-legal"><LegalLinks locale={locale} /></p>
      {/* "Send my number" stays in sight: the chat is a line here, not a bar over it (#1200). */}
      <HelpLine locale={locale} contact={contact} chat />
    </form>
  </>;
}

/** After sending a wish. The shop answers the same for every number, so the page says what the limit of 5 days means. */
export function WaitingStep({ setup, steps }: StepProps) {
  const { locale, products, contact } = setup;
  const t = waitingWords[locale];
  if (!steps.waited) return null;
  const { productId, packageMl, quantity, date, mobile } = steps.waited;
  const name = products.find(({ id }) => id === productId)?.name ?? steps.products.find(({ id }) => id === productId)?.name ?? "";
  return <main className="sato-width sato-step sato-sent">
    <h1 tabIndex={-1}>{t.sentTitle}</h1>
    <section className="sato-receipt" aria-label={t.status}>
      <p>{t.status}</p>
      <strong>{t.waiting}</strong>
      <Wish name={name} packageMl={packageMl} quantity={quantity} date={date} locale={locale} />
    </section>
    <h2>{t.next}</h2>
    <ol>
      <li><strong>{date ? t.weSend : t.suggest}</strong><p>{t.weSendText(formatPhone(mobile))}</p></li>
      <li><strong>{t.youAnswer}</strong><p>{t.youAnswerText}</p></li>
      {date && <li><strong>{t.noContact}</strong><p>{t.noContactText}</p></li>}
    </ol>
    <p className="sato-fine">{t.limit}</p>
    {date ? <button type="button" className="sato-button sato-quiet" onClick={steps.goBack}>{t.another}</button> : <Link className="sato-button sato-quiet" href={`/${locale}#catalog`} prefetch={false}>{t.berries}</Link>}
    <ContactCard locale={locale} contact={contact} about="questions" />
  </main>;
}

/** On the day step after the wish found room: the day, or a free day of the berry, can be reserved at once. */
export function RoomAgainNote({ setup: { locale }, steps }: StepProps) {
  const t = waitingWords[locale];
  return <div role="status">{steps.roomAgain !== undefined && <Note title={steps.roomAgain ? capital(t.room(wishDay(steps.roomAgain, locale))) : t.free} text={t.roomText} />}</div>;
}
