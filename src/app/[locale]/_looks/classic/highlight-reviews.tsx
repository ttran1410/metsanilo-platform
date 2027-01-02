"use client";

import Link from "next/link";
import { ArrowRight, MessageSquare } from "lucide-react";
import { formatDecimal, type Locale } from "@/lib/format";
import { highlightWords } from "../../_shop/highlight-words";

export type FeaturedReviewItem = {
  id: string;
  displayName: string;
  rating: number;
  text: string;
  verifiedBuyer?: boolean;
  orderId?: string | null;
};

export function HighlightReviews({
  locale,
  reviews = [],
  ratingAvg = 4.92,
  reviewCount = 128,
}: {
  locale: Locale;
  reviews: FeaturedReviewItem[];
  ratingAvg?: number;
  reviewCount?: number;
}) {
  if (!reviews || reviews.length === 0) return null;

  const copy = {
    fi: {
      eyebrow: "MITÄ ASIAKKAAMME SANOVAT",
       score: `${formatDecimal(ratingAvg, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${formatDecimal(5, locale, { minimumFractionDigits: 1 })} Tyytyväisyys`,
      countNote: reviewCount === 1 ? "1 julkaistu arvostelu" : `${reviewCount} julkaistua arvostelua`,
      verifiedBadge: "✓ Vahvistettu ostaja",
      publicReview: "Julkinen arvostelu",
      readAll: "Lue kaikki arvostelut",
    },
    en: {
      eyebrow: "WHAT OUR CUSTOMERS SAY",
       score: `${formatDecimal(ratingAvg, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${formatDecimal(5, locale, { minimumFractionDigits: 1 })} Rating`,
      countNote: reviewCount === 1 ? "1 published review" : `${reviewCount} published reviews`,
      verifiedBadge: "✓ Verified buyer",
      publicReview: "Public review",
      readAll: "Read all reviews",
    },
  }[locale];
  const words = highlightWords[locale];

  return (
    <section className="shell py-10 md:py-14 my-4">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 mb-8 border-b border-[var(--store-line)]">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-[var(--moss)]">{copy.eyebrow}</p>
          <h2 className="text-2xl md:text-3xl font-serif font-semibold text-[var(--store-ink)] mt-1 tracking-tight">{words.title}</h2>
          <p className="mt-2 text-sm text-[var(--store-muted)]">{words.picked} · <Link href={`/${locale}/reviews`} className="inline-block py-2 font-bold text-[var(--moss)] underline underline-offset-4">{words.all}</Link></p>
        </div>

        <div className="inline-flex items-center gap-2.5 bg-[var(--store-primary-soft)] border border-[var(--store-primary-soft-strong)] px-4 py-2 rounded-full text-xs font-bold text-[var(--store-ink)] shadow-xs">
          <span className="text-amber-500 text-sm" aria-hidden="true">{"★".repeat(Math.round(ratingAvg))}{"☆".repeat(5 - Math.round(ratingAvg))}</span>
          <span className="font-extrabold">{copy.score}</span>
          <span className="text-[var(--store-line)]">·</span>
          <span className="text-[var(--store-muted)]">{copy.countNote}</span>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {reviews.slice(0, 3).map((review) => (
          <article
            key={review.id}
            className="p-6 rounded-2xl bg-[var(--store-surface)] border border-[var(--store-line)] shadow-xs hover:shadow-md hover:-translate-y-1 transition-all duration-200 flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1 text-amber-500 text-sm">
                  {"★".repeat(review.rating)}
                  {"☆".repeat(5 - review.rating)}
                </div>
                <span className="text-2xl text-[var(--moss)] leading-none select-none font-serif font-bold">“</span>
              </div>
              <p className="text-[1.025rem] text-[var(--store-ink)] leading-relaxed">
                &quot;{review.text}&quot;
              </p>
            </div>

            <div className="mt-6 pt-3.5 border-t border-[var(--store-line)] flex items-center justify-between text-xs">
              <span className="font-bold text-[var(--store-ink)]">— {review.displayName}</span>
              {review.verifiedBuyer ? (
                <span className="bg-[var(--store-primary-soft)] text-[var(--moss)] font-bold px-2.5 py-1 rounded-full border border-[var(--store-primary-soft-strong)] text-[0.75rem]">
                  {copy.verifiedBadge}
                </span>
              ) : (
                <span className="bg-[var(--store-surface-muted)] text-[var(--store-muted)] font-medium px-2.5 py-1 rounded-full text-[0.75rem]">
                  {copy.publicReview}
                </span>
              )}
            </div>
          </article>
        ))}
      </div>

      <div className="mt-8 text-center">
        <Link
          href={`/${locale}/reviews`}
          className="btn btn-secondary rounded-full px-6 py-2.5 text-sm font-extrabold gap-2 inline-flex items-center shadow-xs hover:shadow-sm"
        >
          <MessageSquare aria-hidden="true" />{copy.readAll}<ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
