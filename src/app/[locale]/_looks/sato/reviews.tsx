import Link from "next/link";
import { formatDecimal, type Locale } from "@/lib/format";
import { highlightWords } from "../../_shop/highlight-words";
import type { HomeData } from "../../_shop/load";

/** Of every place that shows reviews. */
export const reviewsWords = {
  fi: { label: "Mitä asiakkaamme sanovat", satisfaction: "Tyytyväisyys", count: (count: number) => count === 1 ? "1 julkaistu arvostelu" : `${count} julkaistua arvostelua`, buyer: "Vahvistettu ostaja", all: "Lue kaikki arvostelut", stars: (rating: number) => `${rating}/5 tähteä` },
  en: { label: "What our customers say", satisfaction: "Satisfaction", count: (count: number) => count === 1 ? "1 published review" : `${count} published reviews`, buyer: "Verified buyer", all: "Read all reviews", stars: (rating: number) => `${rating} out of 5 stars` },
} satisfies Record<Locale, unknown>;

type Highlights = NonNullable<HomeData["highlights"]>;

export function Stars({ rating, label }: { rating: number; label?: string }) {
  const full = Math.max(0, Math.min(5, Math.round(rating)));
  return <span className="sato-stars" {...label ? { role: "img", "aria-label": label } : { "aria-hidden": true }}>{"★".repeat(full)}{"☆".repeat(5 - full)}</span>;
}

/** "★★★★★ 4,8 / 5, 22 julkaistua arvostelua" */
export function ReviewScore({ locale, ratingAvg, reviewCount, withWord = false }: Pick<Highlights, "ratingAvg" | "reviewCount"> & { locale: Locale; withWord?: boolean }) {
  const t = reviewsWords[locale];
  return <p className="sato-score"><Stars rating={ratingAvg} /> <strong>{formatDecimal(ratingAvg, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / 5{withWord && ` ${t.satisfaction}`}</strong>, {t.count(reviewCount)}</p>;
}

export function Reviews({ locale, reviews, ...score }: Highlights & { locale: Locale }) {
  const t = reviewsWords[locale];
  const words = highlightWords[locale];
  return <section className="sato-width sato-reviews" aria-labelledby="reviews-title">
    <p className="sato-label">{t.label}</p>
    <h2 id="reviews-title">{words.title}</h2>
    <p className="sato-fine">{words.picked} · <Link className="sato-link" href={`/${locale}/reviews`} prefetch={false}>{words.all}</Link></p>
    <ReviewScore locale={locale} {...score} withWord />
    <ul>{reviews.map(({ id, rating, text, displayName, verifiedBuyer }) => <li key={id}>
      <Stars rating={rating} label={t.stars(rating)} />
      <p>“{text}”</p>
      <div><strong>{displayName}</strong>{verifiedBuyer && <span><span aria-hidden="true">✓ </span>{t.buyer}</span>}</div>
    </li>)}</ul>
    <Link className="sato-button sato-quiet" href={`/${locale}/reviews`} prefetch={false}>{t.all}</Link>
  </section>;
}
