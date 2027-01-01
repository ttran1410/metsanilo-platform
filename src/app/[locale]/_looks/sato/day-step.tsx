"use client";

import { useState } from "react";
import { formatLitres } from "@/lib/format";
import { canTakeSeveral } from "../../_shop/catalog";
import { byTime } from "../../_shop/order-words";
import { capital, price, reservationWords } from "../../_shop/reservation-words";
import { Note } from "./contact";
import { Days } from "./days";
import { ChosenBerry, LostNote, type StepProps } from "./reservation";
import { RoomAgainNote } from "./wait-step";

/** Step 2: the number of buckets, the day, and pickup or delivery. */
export function DayStep({ setup, steps }: StepProps) {
  const { locale, pickup } = setup;
  const t = reservationWords[locale];
  const { chosen, several, date, method } = steps;
  if (!chosen) return null;
  return <>
    <RoomAgainNote setup={setup} steps={steps} />
    {steps.changedSize && <div role="alert"><Note bad title={steps.changedSize.title} text={steps.changedSize.before} /></div>}
    {steps.lost?.why !== "number" && <LostNote setup={setup} steps={steps} />}
    <ChosenBerry setup={setup} steps={steps} />
    {several ? steps.most > 0 && <Buckets setup={setup} steps={steps} /> : <p className="sato-only-one"><strong>{t.onlyOne(formatLitres(chosen.volumeMl, locale))}</strong>{steps.product?.packages.some(canTakeSeveral) && ` ${t.severalOf10}`}</p>}
    {steps.lost?.why === "number" && <LostNote setup={setup} steps={steps} />}
    <Days key={`${steps.productId}:${steps.packageId}`} setup={setup} steps={steps} />
    <fieldset className="sato-method">
      <legend>{t.methodTitle}</legend>
      <div>
        <button type="button" className="sato-choice" aria-pressed={method === "PICKUP"} onClick={() => steps.setMethod("PICKUP")}><strong>{t.pickup}</strong><small>{pickup.name}</small></button>
        <button type="button" className="sato-choice" aria-pressed={method === "DELIVERY"} onClick={() => steps.setMethod("DELIVERY")}><strong>{t.delivery}</strong><small>{t.deliveryPrice}</small></button>
      </div>
      <div className="sato-place">{method === "PICKUP" ? <><strong>{t.pickupPoint}: {pickup.name}</strong><p>{[pickup.address, capital(byTime(pickup.time, locale) ?? ""), pickup.instructions].filter(Boolean).join("\n")}</p></> : <><strong>{t.delivery}</strong><p>{t.deliveryHelp}</p></>}</div>
    </fieldset>
    <button type="button" className="sato-button sato-next-step" disabled={!date} onClick={steps.openDetails}>{date ? t.continue : t.chooseDayFirst}</button>
  </>;
}

const QUICK = [1, 2, 3, 4, 5];

function Buckets({ setup: { locale }, steps }: StepProps) {
  const t = reservationWords[locale];
  const { quantity, most, setBuckets } = steps;
  const [typing, setTyping] = useState(quantity > 5);
  /** What stands in the field while somebody types, which can be empty for a moment. */
  const [text, setText] = useState<string>();
  const open = most > 5 && (typing || quantity > 5);
  function type(value: string) {
    // Whole buckets only: "1,5" means 1.
    const number = Number(value.trim().match(/^\d+/)?.[0]);
    if (number > 0) setBuckets(number);
    setText(number > most ? undefined : value);
  }
  const step = (number: number) => { setText(undefined); setBuckets(number); };
  return <fieldset className="sato-buckets">
    <legend>{t.howMany}</legend>
    <div className="sato-bucket-buttons">
      {QUICK.map((number) => <button key={number} type="button" className="sato-choice" aria-pressed={quantity === number && !open} aria-label={t.buckets(number)} disabled={number > most} onClick={() => { setTyping(false); step(number); }}>{number}</button>)}
      <button type="button" className="sato-choice" aria-expanded={open} aria-pressed={open} disabled={most <= 5} onClick={() => { setTyping(true); if (quantity < 6) step(6); }}>{t.more}</button>
    </div>
    {open && <div className="sato-bucket-field">
      <button type="button" aria-label={t.less} aria-disabled={quantity <= 1 || undefined} onClick={() => { if (quantity > 1) step(quantity - 1); }}>−</button>
      <label><span>{t.typeNumber}</span><input type="text" inputMode="numeric" autoComplete="off" maxLength={4} value={text ?? quantity} onChange={(event) => type(event.target.value)} onBlur={() => setText(undefined)} onFocus={(event) => event.target.select()} /></label>
      <button type="button" aria-label={t.add} aria-disabled={quantity >= most || undefined} onClick={() => { if (quantity < most) step(quantity + 1); }}>+</button>
    </div>}
    <p className="sato-bucket-total" aria-live="polite"><strong>{t.buckets(quantity)}, {formatLitres(steps.volumeMl, locale)}&nbsp;l</strong><strong>{price(steps.totalCents, locale)}</strong></p>
    <p className="sato-fine" role="status">{steps.lowered && <strong>{t.lowered(quantity)} </strong>}{t.most(most)}</p>
  </fieldset>;
}
