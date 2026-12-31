"use client";

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { price, pricePerLitre, reservationWords, shortDay, sizeText } from "../../_shop/reservation-words";
import type { ReservationSetup } from "../../_shop/use-reservation";
import { useReservationSteps, type ReservationSteps } from "../../_shop/use-reservation-steps";
import { BerryList } from "./berry-list";
import { HelpLine, LegalLinks, Note } from "./contact";
import { DayStep } from "./day-step";
import { DetailsStep } from "./details-step";
import { SentStep } from "./sent-step";

export type StepProps = { setup: ReservationSetup; steps: ReservationSteps };

/** The reservation, one question at a time. `children` is what stands under the day step. */
export function Reservation({ setup, noticeText, footer, children }: { setup: ReservationSetup; noticeText: string; footer: ReactNode; children: ReactNode }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const steps = useReservationSteps(setup, pageRef);
  const { locale } = setup;
  const t = reservationWords[locale];
  const { step } = steps;
  if (step === "sent") return <div ref={pageRef}><SentStep setup={setup} steps={steps} />{footer}</div>;
  return <div ref={pageRef}><main className={`sato-width sato-step${step === "details" ? " sato-details" : ""}`}>
    <div className="sato-step-bar">
      {steps.canGoBack ? <button type="button" className="sato-link" onClick={steps.goBack}>{t.back}</button> : <Link className="sato-link" href={`/${locale}`} prefetch={false}>{t.back}</Link>}
      <span>{t.step(steps.stepNumber)}</span>
    </div>
    <h1 tabIndex={-1}>{step === "berry" ? t.berryTitle : step === "day" ? t.dayTitle : t.detailsTitle}</h1>
    {step === "details" ? <DetailsStep setup={setup} steps={steps} /> : <>
      {noticeText && !steps.date && <div role="status"><Note text={noticeText} /></div>}
      {step === "berry" ? <BerryList setup={setup} steps={steps} /> : <DayStep setup={setup} steps={steps} />}
      <HelpLine locale={locale} contact={setup.contact} />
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

/** Said where the day is asked again. */
export const NoRoomNote = ({ setup: { locale }, steps }: StepProps) => <div role="alert">{steps.lostDate && <Note bad title={reservationWords[locale].noRoom(shortDay(steps.lostDate, locale))} text={reservationWords[locale].noRoomHelp} />}</div>;

