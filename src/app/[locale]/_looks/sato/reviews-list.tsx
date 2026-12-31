"use client";

import { useEffect, useRef, useState } from "react";
import { dateKeyInTimezone, formatStorefrontDate, type Locale } from "@/lib/format";
import type { ReviewsData } from "../../_shop/load";
import { Stars, reviewsWords } from "./reviews";

const words = {
  fi: { filter: "Näytä tähtien mukaan", all: "Kaikki", sort: "Järjestä", newest: "Uusimmat ensin", highest: "Korkein arvio", publicReview: "Julkinen arvostelu", reply: "Vastaus myyjältä (Metsänilo):", more: "Näytä lisää", verified: "Vahvistettu ostaja tarkoittaa, että olemme tarkistaneet hänen ostaneen meiltä. Muiden arvostelujen kirjoittajia emme ole tarkistaneet." },
  en: { filter: "Show by stars", all: "All", sort: "Sort", newest: "Newest first", highest: "Highest rated", publicReview: "Public review", reply: "Seller reply (Metsänilo):", more: "Show more", verified: "Verified buyer means that we have checked that the person bought from us. We have not checked who wrote the other reviews." },
} satisfies Record<Locale, Record<string, string>>;

const AT_ONCE = 10;

export function ReviewsList({ locale, timezone, reviews }: Pick<ReviewsData, "locale" | "timezone" | "reviews">) {
  const t = words[locale];
  const { buyer, stars } = reviewsWords[locale];
  const [rating, setRating] = useState<number>();
  const [order, setOrder] = useState<"newest" | "highest">("newest");
  const [shown, setShown] = useState(AT_ONCE);
  /** The first review that "Show more" brought, so the keyboard goes on from there. */
  const firstNew = useRef<HTMLLIElement>(null);
  const showedMore = useRef(false);
  useEffect(() => {
    if (showedMore.current) firstNew.current?.focus({ preventScroll: true });
    showedMore.current = false;
  }, [shown]);

  // Only stars that somebody gave, so no choice leads to an empty list.
  const given = [5, 4, 3, 2, 1].filter((item) => reviews.some((review) => review.rating === item));
  const chosen = reviews.filter((review) => !rating || review.rating === rating)
    .sort((a, b) => (order === "highest" ? b.rating - a.rating : 0) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const choose = (next?: number) => { setRating(next); setShown(AT_ONCE); };
  return <>
    <div className="sato-filter">
      <div role="group" aria-label={t.filter}>
        <button type="button" aria-pressed={!rating} onClick={() => choose()}>{t.all} ({reviews.length})</button>
        {given.map((item) => <button key={item} type="button" aria-pressed={rating === item} aria-label={stars(item)} onClick={() => choose(item)}>{item} ★</button>)}
      </div>
      <label>{t.sort} <select value={order} onChange={(event) => setOrder(event.target.value === "highest" ? "highest" : "newest")}><option value="newest">{t.newest}</option><option value="highest">{t.highest}</option></select></label>
    </div>
    <p className="sato-fine">{t.verified}</p>
    <ul className="sato-review-list">{chosen.slice(0, shown).map((review, index) => <li key={review.id} className="sato-card" {...index === shown - AT_ONCE ? { ref: firstNew, tabIndex: -1 } : {}}>
      <div><strong>{review.displayName}</strong><span className={review.verifiedBuyer ? "sato-buyer" : undefined}>{review.verifiedBuyer && <span aria-hidden="true">✓ </span>}{review.verifiedBuyer ? buyer : t.publicReview}</span><small>{formatStorefrontDate(dateKeyInTimezone(timezone, review.createdAt), locale)}</small></div>
      <Stars rating={review.rating} label={stars(review.rating)} />
      <p>“{review.displayText}”</p>
      {review.sellerReplyText && <div className="sato-reply"><strong>{t.reply}</strong><p>“{review.sellerReplyText}”</p></div>}
    </li>)}</ul>
    {chosen.length > shown && <button type="button" className="sato-button sato-quiet" onClick={() => { showedMore.current = true; setShown(shown + AT_ONCE); }}>{t.more}</button>}
  </>;
}
