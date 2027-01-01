"use client";

import Image from "next/image";
import { formatLitres } from "@/lib/format";
import { canOrderVolume, canTakeSeveral, canWaitForBerry, isHarvestPaused, isSizeFull, mostBuckets, newDaysOffer, packageSizes, photosOf, type PublicProduct } from "../../_shop/catalog";
import { newDaysLabel, waitingWords } from "../../_shop/waiting-words";
import { price, reservationWords } from "../../_shop/reservation-words";
import type { StepProps } from "./reservation";

/** Every berry with its sizes: the first step, and the list for changing the berry later. */
export function BerryList({ setup: { locale }, steps, onChosen }: StepProps & { onChosen?: () => void }) {
  const t = reservationWords[locale];
  const choose = (product: PublicProduct, packageId: string) => { steps.choose(product.id, packageId); onChosen?.(); };
  if (steps.products.length === 0) return <p>{t.noDays}</p>;
  return <ul className="sato-berry-list">{steps.products.map((product) => {
    const { main, smaller } = packageSizes(product);
    const { large } = photosOf(product);
    const quantity = main && canTakeSeveral(main) && steps.several ? Math.max(1, Math.min(steps.quantity, mostBuckets(product))) : 1;
    const newDays = steps.waitingList ? newDaysOffer(product) : undefined;
    const isChosen = (id: string) => product.id === steps.productId && id === steps.packageId;
    const isFree = (volumeMl: number) => canOrderVolume(product, volumeMl);
    return <li key={product.id}>
      {large ? <Image src={large.url} alt="" width={128} height={100} unoptimized /> : <span className="sato-no-photo" aria-hidden="true">{product.name.charAt(0)}</span>}
      <h2>{product.name}</h2>
      {main && <button type="button" className="sato-choice" aria-pressed={isChosen(main.id)} disabled={!isFree(main.volumeMl)} onClick={() => choose(product, main.id)}>
        <strong>{quantity > 1 && `${quantity} × `}{t.bucket(formatLitres(main.volumeMl, locale))}</strong><span>{price(main.priceCents * quantity, locale)}</span>
        {!isFree(main.volumeMl) ? <small>{isHarvestPaused(product) ? t.berryPaused : isSizeFull(product, main.volumeMl) ? t.full : t.noDaysNow}</small> : !steps.keepsDay(product, main.volumeMl * quantity) && <small>{t.otherDay}</small>}
      </button>}
      {newDays && main && <button type="button" className="sato-button sato-quiet sato-new-days" onClick={() => steps.openNewDays(product)}><span className="sr-only">{product.name}: </span>{newDaysLabel(newDays, locale)}</button>}
      {/* Every day is full, and one can be waited for: step 2 lets the customer press it (#1196). */}
      {main && !isFree(main.volumeMl) && steps.waitingList && canWaitForBerry(product) && <button type="button" className="sato-link sato-wait-berry" onClick={() => choose(product, main.id)}><span className="sr-only">{product.name}: </span>{waitingWords[locale].askBerry}</button>}
      {smaller.length > 0 && <div className="sato-smaller"><p>{t.smaller}</p><ul>{smaller.map((size) => {
        const text = `${formatLitres(size.volumeMl, locale)}\u00a0l, ${price(size.priceCents, locale)}`;
        return <li key={size.id}>{isFree(size.volumeMl) ? <button type="button" className="sato-link" aria-pressed={isChosen(size.id)} onClick={() => choose(product, size.id)}><span className="sr-only">{product.name}, </span>{text}</button> : <span>{text}, {isSizeFull(product, size.volumeMl) ? t.whyFull : t.whyNoDays}</span>}</li>;
      })}</ul></div>}
    </li>;
  })}</ul>;
}
