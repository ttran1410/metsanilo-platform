"use client";

import type { InputHTMLAttributes, ReactNode } from "react";
import { PhoneField } from "@/app/phone-field";
import { hasFiveDigitPostcodes, POSTCODE_MAX_LENGTH } from "@/domain/postcode";
import type { ReservationField } from "../../_shop/order-form-validation";
import { paymentText } from "@/domain/payment-method-names";
import { byTime } from "../../_shop/order-words";
import { capital, longDay, price, reservationWords } from "../../_shop/reservation-words";
import { HelpLine, LegalLinks, Note, PausedNote, ReceivedNote } from "./contact";
import { ChosenBerry, type StepProps } from "./reservation";

type TextField = Exclude<ReservationField, "productId" | "packageId" | "fulfillmentDate" | "mobile">;

/** The name of a field, what helps to fill it in, and what is wrong with it. */
export function Field({ name, label, help, error, children }: { name: string; label: string; help?: string; error?: string; children: ReactNode }) {
  return <div className={`sato-field${error ? " sato-field-wrong" : ""}`} data-field={name}>
    <label htmlFor={name}>{label}</label>
    {help && <small id={`${name}-help`}>{help}</small>}
    {error && <p id={`${name}-error`} className="sato-error">{error}</p>}
    {children}
  </div>;
}

/** Step 3: who the reservation is for, and sending it. */
export function DetailsStep({ setup, steps }: StepProps) {
  const { locale, pickup, country, usualCity, contact, paymentMethods } = setup;
  const t = reservationWords[locale];
  const { date, method, typed, type, fieldErrors, totalCents, problem, changedSize } = steps;
  const delivery = method === "DELIVERY";
  const described = (name: ReservationField, help?: string) => ({
    id: name, name, "aria-invalid": fieldErrors[name] ? true : undefined,
    "aria-describedby": [fieldErrors[name] && `${name}-error`, help && `${name}-help`].filter(Boolean).join(" ") || undefined,
  });
  const text = (name: TextField, label: string, input: InputHTMLAttributes<HTMLInputElement>, help?: string) => <Field name={name} label={label} help={help} error={fieldErrors[name]}>
    <input {...described(name, help)} value={typed[name]} onChange={(event) => type(name, event.target.value)} {...input} />
  </Field>;
  return <>
    <aside className="sato-summary">
      <ChosenBerry setup={setup} steps={steps} quiet>
        <div>
          <p>{capital(longDay(date, locale))}{"\n"}{delivery ? t.delivery : [`${t.pickup}: ${pickup.name}`, pickup.address, capital(byTime(pickup.time, locale) ?? "")].filter(Boolean).join("\n")}</p>
          <button type="button" className="sato-link" onClick={steps.goBack}>{t.changeDay}</button>
        </div>
        <p className="sato-total"><strong>{t.total}</strong>{delivery && <span>{t.withoutDelivery}</span>}<strong>{price(totalCents, locale)}</strong></p>
      </ChosenBerry>
    </aside>
    <form onSubmit={(event) => void steps.send(event)} noValidate>
      <div data-refusal tabIndex={-1} role="alert">{problem === "paused" ? <PausedNote locale={locale} contact={contact} notSent />
        : problem === "received" ? <ReceivedNote locale={locale} contact={contact} />
        : problem === "no answer" ? <Note bad title={t.noAnswer} text={t.noAnswerText} />
        : problem ? <Note bad title={t.notSentNow} text={t.notSentNowText} />
        : changedSize && <Note bad title={changedSize.title} text={[changedSize.before, changedSize.next].filter(Boolean).join(" ")} />}</div>
      {text("customerName", t.name, { autoComplete: "name", maxLength: 120, required: true })}
      <Field name="mobile" label={t.mobile} help={t.mobileHelp} error={fieldErrors.mobile}>
        <PhoneField {...described("mobile", t.mobileHelp)} className="sato-phone-box" home={country} locale={locale} value={typed.mobile} onChange={(value) => type("mobile", value)} autoComplete="tel" maxLength={30} required />
      </Field>
      {delivery && <>
        {text("streetAddress", t.street, { autoComplete: "street-address", maxLength: 160, required: true })}
        {text("postalCode", t.postalCode, { autoComplete: "postal-code", ...hasFiveDigitPostcodes(country) ? { inputMode: "numeric", maxLength: 5 } : { maxLength: POSTCODE_MAX_LENGTH } })}
        {/* The placeholder is the same text again, or Chrome keeps the usual city when it fills in a saved address from elsewhere (#1157). */}
        {text("city", t.city, { autoComplete: "address-level2", maxLength: 100, placeholder: usualCity, onFocus: (event) => event.target.select() }, usualCity ? t.cityHelp : undefined)}
      </>}
      {text("email", t.email, { type: "email", autoComplete: "email", maxLength: 254 }, t.emailHelp)}
      <Field name="notes" label={t.message} help={delivery ? t.messageHelpDelivery : t.messageHelpPickup}>
        <textarea id="notes" name="notes" aria-describedby="notes-help" rows={3} maxLength={1000} value={typed.notes} onChange={(event) => type("notes", event.target.value)} />
      </Field>
      <label className="sato-check"><input type="checkbox" name="marketingConsent" checked={typed.marketingConsent} onChange={(event) => type("marketingConsent", event.target.checked)} /><span>{t.offers}</span></label>
      {problem !== "paused" && problem !== "received" && <button type="submit" className="sato-button sato-next-step" aria-disabled={steps.sending || undefined}>{steps.sending ? t.sending : problem === "no answer" || changedSize ? t.sendAgain : t.send}</button>}
      <div className="sato-fine"><p>{paymentText(paymentMethods, locale)} {t.validOnceConfirmed}</p><p>{t.dataUse}</p></div>
      <p className="sato-legal"><LegalLinks locale={locale} /></p>
      <HelpLine locale={locale} contact={contact} chat />
    </form>
  </>;
}
