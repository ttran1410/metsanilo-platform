"use client";

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { price, pricePerLitre, reservationWords, shortDay, sizeText } from "../../_shop/reservation-words";
import type { ReserveNotice } from "../../_shop/reserve-selection";
import type { ReservationSetup } from "../../_shop/use-reservation";
import { useReservationSteps, type ReservationSteps } from "../../_shop/use-reservation-steps";
import { BerryList } from "./berry-list";
import { HelpLine, LegalLinks, Note } from "./contact";
import { DayStep } from "./day-step";
import { DetailsStep } from "./details-step";
import { SentStep } from "./sent-step";
import { WaitingStep, WaitStep } from "./wait-step";
import { newDaysLabel, waitingWords, wishDay } from "../../_shop/waiting-words";

export type StepProps = { setup: ReservationSetup; steps: ReservationSteps };

/** The reservation, one question at a time. `children` is what stands under the day step. */
export function Reservation({ setup, notice: linkNotice, footer, children }: { setup: ReservationSetup; notice?: ReserveNotice; footer: ReactNode; children: ReactNode }) {
  // A full berry that can be waited for opens its days instead of saying that it is sold out (#1196).
  const notice = setup.waitFor ? undefined : linkNotice;
  const pageRef = useRef<HTMLDivElement>(null);
  const steps = useReservationSteps(setup, pageRef);
  const { locale } = setup;
  const t = reservationWords[locale];
  const { step } = steps;
  const linkNote = notice && !steps.date && !steps.lost && <div role="status"><Note {...t.notices[notice]} /></div>;
  if (step === "sent") return <div ref={pageRef}><SentStep setup={setup} steps={steps} />{footer}</div>;
  if (step === "waiting") return <div ref={pageRef}><WaitingStep setup={setup} steps={steps} />{footer}</div>;
  const form = step === "details" || step === "wait";
  return <div ref={pageRef}><main className={`sato-width sato-step${form ? " sato-details" : ""}`}>
    <div className="sato-step-bar">
      {steps.canGoBack ? <button type="button" className="sato-link" onClick={steps.goBack}>{t.back}</button> : <Link className="sato-link" href={`/${locale}`} prefetch={false}>{t.back}</Link>}
      {/* The waiting list is not a step of the reservation. */}
      {step !== "wait" && <span>{t.step(steps.stepNumber)}</span>}
    </div>
    {step === "berry" && linkNote}
    <h1 tabIndex={-1}>{step === "berry" ? t.berryTitle : step === "day" ? t.dayTitle : step === "wait" && steps.wait ? steps.wait.date ? waitingWords[locale].title(wishDay(steps.wait.date, locale)) : newDaysLabel({ coming: !!steps.product?.newDays?.coming }, locale) : t.detailsTitle}</h1>
    {step === "details" ? <DetailsStep setup={setup} steps={steps} /> : step === "wait" ? <WaitStep setup={setup} steps={steps} /> : <>
      {step === "day" && linkNote}
      {step === "berry" && <LostNote setup={setup} steps={steps} />}
      {step === "berry" ? <BerryList setup={setup} steps={steps} /> : <DayStep setup={setup} steps={steps} />}
      <HelpLine locale={locale} contact={setup.contact} chat={step === "day"} />
      {step === "day" && <div className="sato-facts">{children}</div>}
      <p className="sato-legal"><LegalLinks locale={locale} /></p>
    </>}
  </main></div>;
}

/** What is chosen, with a button that opens the other berries and sizes in place. */
export function ChosenBerry({ setup, steps, quiet = false, children }: StepProps & { /** A link instead of a button. */ quiet?: boolean; children?: ReactNode }) {
  const { locale } = setup;
  const t = reservationWords[locale];
  const button = useRef<HTMLButtonElement>(null);
  const { product, chosen, quantity, totalCents, changing } = steps;
  if (!product || !chosen) return null;
  return <>
    <div className="sato-chosen">
      <div className={quiet ? undefined : "sato-chosen-berry"}>
        <p><strong>{product.name}</strong>, {sizeText(chosen, quantity, locale)}{!quiet && `, ${price(totalCents, locale)} (${pricePerLitre(chosen, locale)})`}<span role="status">{steps.changed && <span className="sato-changed"><span aria-hidden="true">✓ </span>{t.changed}{quiet && steps.lowered && `. ${t.lowered(quantity)}`}</span>}</span></p>
        <button ref={button} type="button" className={quiet ? "sato-link" : "sato-button sato-quiet"} aria-expanded={changing} onClick={() => steps.setChanging(!changing)}>{changing ? t.keepBerry : t.changeBerry}</button>
      </div>
      {children}
    </div>
    {changing && <BerryList setup={setup} steps={steps} onChosen={() => button.current?.focus({ preventScroll: true })} />}
  </>;
}

/** Said where the day, or the berry, is asked again. */
export function LostNote({ setup: { locale }, steps: { lost } }: StepProps) {
  const words = lost && reservationWords[locale].lost[lost.why];
  return <div role="alert">{words && <Note bad title={words.title(shortDay(lost.date, locale))} text={words.text} />}</div>;
}
