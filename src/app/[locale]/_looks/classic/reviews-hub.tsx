"use client";

import { useState } from "react";
import { PenLine, Star } from "lucide-react";
import { dateKeyInTimezone, formatDecimal, formatStorefrontDate, type Locale } from "@/lib/format";
import { ReviewModal } from "./review-modal";

export type PublishedReview = {
  id: string;
  displayName: string;
  rating: number;
  displayText: string | null;
  verifiedBuyer: boolean;
  verificationType: "DIGITAL_ORDER" | "HISTORICAL_MATCH" | "STAFF_MANUAL" | "UNVERIFIED";
  sellerReplyText: string | null;
  sellerRepliedAt: string | null;
  productId: string | null;
  createdAt: string;
};

export function ReviewsHub({
  locale,
  initialReviews = [],
  rollup,
  timezone,
}: {
  locale: Locale;
  initialReviews: PublishedReview[];
  rollup: { ratingAvg: number; reviewCount: number; starDistribution: Record<string, number> };
  timezone: string;
}) {
  const reviewsList = initialReviews;
  const [starFilter, setStarFilter] = useState<number | "all">("all");
  const [productFilter] = useState<string | "all">("all");
  const [sortBy, setSortBy] = useState<"newest" | "highest">("newest");
  const [visibleCount, setVisibleCount] = useState(10);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const copy = {
    fi: {
      eyebrow: "ASIAKASKOKEMUKSET",
      title: "Aitoja kokemuksia Satakunnan tuoreista metsämarjoista.",
      publishedCount: (count: number) => count === 1 ? "1 julkaistu arvostelu" : `${count} julkaistua arvostelua`,
      emptyTitle: "Ei vielä arvosteluja",
      invitation: "Kerro ensimmäisenä, millaisia marjat olivat ja miten nouto tai toimitus sujui.",
      writeBtn: "Kirjoita arvostelu",
      all: "Kaikki",
      stars: "tähteä",
      blueberry: "Mustikka",
      lingonberry: "Puolukka",
      sortNewest: "Uusimmat ensin",
      sortHighest: "Korkein arvio",
      sortLabel: "Järjestä:",
      verifiedBuyer: "Vahvistettu ostaja",
      verifiedCustomer: "Vahvistettu asiakas",
      publicReview: "Julkinen arvostelu",
      sellerReplyTitle: "Vastaus myyjältä (Metsänilo):",
      noReviews: "Ei arvosteluja valitulla suodattimella.",
      loadMore: "Lataa lisää arvosteluja",
      showingCount: (visible: number, total: number) => `Näytetään ${Math.min(visible, total)} / ${total} arvostelusta`,
    },
    en: {
      eyebrow: "CUSTOMER EXPERIENCES",
      title: "Genuine reviews from Satakunta fresh forest berries.",
      publishedCount: (count: number) => count === 1 ? "1 published review" : `${count} published reviews`,
      emptyTitle: "No reviews yet",
      invitation: "Be the first to share how the berries tasted and how pickup or delivery went.",
      writeBtn: "Write a Review",
      all: "All",
      stars: "stars",
      blueberry: "Blueberry",
      lingonberry: "Lingonberry",
      sortNewest: "Newest first",
      sortHighest: "Highest rated",
      sortLabel: "Sort by:",
      verifiedBuyer: "Verified buyer",
      verifiedCustomer: "Verified customer",
      publicReview: "Public review",
      sellerReplyTitle: "Seller reply (Metsänilo):",
      noReviews: "No reviews found matching the filter.",
      loadMore: "Load more reviews",
      showingCount: (visible: number, total: number) => `Showing ${Math.min(visible, total)} of ${total} reviews`,
    },
  }[locale];

  const { reviewCount: totalReviewsCount, ratingAvg: avgRating, starDistribution: dist } = rollup;
  const writeButton = (
    <button
      type="button"
      className="btn btn-accent text-white font-extrabold text-sm px-5 py-2.5 rounded-full shadow-xs transition-all mt-2 flex items-center justify-center md:justify-start gap-2 cursor-pointer"
      onClick={() => setIsModalOpen(true)}
    >
      <PenLine className="w-4 h-4" />
      {copy.writeBtn}
    </button>
  );
  const reviewModal = (
    <ReviewModal
      locale={locale}
      isOpen={isModalOpen}
      onClose={() => setIsModalOpen(false)}
    />
  );

  if (totalReviewsCount === 0) {
    return (
      <section className="flex flex-col items-center gap-4 rounded-2xl border border-[var(--store-line)] bg-[var(--store-surface)] px-6 py-12 text-center shadow-sm">
        <h1 className="text-2xl font-extrabold text-[var(--store-ink)]">{copy.emptyTitle}</h1>
        <p className="max-w-md muted">{copy.invitation}</p>
        {writeButton}
        {reviewModal}
      </section>
    );
  }

  // Filtering & Sorting
  const filtered = reviewsList.filter((r) => {
    if (starFilter !== "all" && r.rating !== starFilter) return false;
    if (productFilter !== "all" && r.productId !== productFilter) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === "highest") return b.rating - a.rating;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const visibleReviews = sorted.slice(0, visibleCount);

  return (
    <div className="space-y-8">
      {/* 1. Rating Summary & Scorecard */}
      <section className="p-6 md:p-8 rounded-2xl bg-[var(--store-surface)] border border-[var(--store-line)] shadow-sm grid gap-6 md:grid-cols-12 items-center">
        <div className="md:col-span-5 space-y-3 text-center md:text-left border-b md:border-b-0 md:border-r border-[var(--store-line)] pb-6 md:pb-0 md:pr-6">
          <div className="inline-block px-3 py-1 bg-[var(--store-surface-muted)] text-[var(--store-ink)] text-xs font-extrabold uppercase tracking-wider rounded-full">
            {copy.eyebrow}
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-[var(--store-ink)]">{copy.title}</h1>
          <div className="flex items-center justify-center md:justify-start gap-2">
            <span className="text-3xl font-extrabold text-[var(--forest)]">{formatDecimal(avgRating, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
            <span className="muted font-semibold text-lg">/ {formatDecimal(5, locale, { minimumFractionDigits: 1 })}</span>
            <span className="inline-flex text-amber-500 ml-1" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <Star key={index} className={`w-4 h-4 ${index < Math.round(avgRating) ? "fill-current" : ""}`} />)}</span>
          </div>
          <p className="text-xs muted font-medium">
            {copy.publishedCount(totalReviewsCount)}
          </p>
          {writeButton}
        </div>

        {/* Histogram */}
        <div className="md:col-span-7 space-y-2">
          {([5, 4, 3, 2, 1] as const).map((star) => {
            const count = dist[String(star)] || 0;
            const pct = Math.round((count / totalReviewsCount) * 100);
            return (
              <div key={star} className="flex items-center text-xs gap-3">
                <span className="w-12 font-bold text-[var(--store-ink)]">{star} ★</span>
                <div className="flex-1 h-3 bg-[var(--store-surface-muted)] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 rounded-full transition-all duration-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="w-12 text-right font-mono font-semibold muted tabular-nums">
                  {pct}% ({count})
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Filter & Sort Bar */}
      <section className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-[var(--store-surface-muted)] border border-[var(--store-line)]">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <button
            type="button"
            className={`px-3.5 py-1.5 rounded-full transition ${
              starFilter === "all" ? "bg-[var(--store-fill)] text-white" : "bg-[var(--store-surface)] text-[var(--store-ink)] border border-[var(--store-line)]"
            }`}
            onClick={() => setStarFilter("all")}
          >
            {copy.all} ({reviewsList.length})
          </button>

          {[5, 4, 3].map((star) => (
            <button
              key={star}
              type="button"
              className={`px-3.5 py-1.5 rounded-full transition ${
                starFilter === star ? "bg-[var(--store-fill)] text-white" : "bg-[var(--store-surface)] text-[var(--store-ink)] border border-[var(--store-line)]"
              }`}
              onClick={() => setStarFilter(star)}
            >
              {star} ★
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold">
          <label className="muted" htmlFor="reviews-sort">{copy.sortLabel}</label>
          <select
            id="reviews-sort"
            className="bg-[var(--store-surface)] border border-[var(--store-line)] rounded-lg px-3 py-1.5 text-xs text-[var(--store-ink)] cursor-pointer"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value === "highest" ? "highest" : "newest")}
          >
            <option value="newest">{copy.sortNewest}</option>
            <option value="highest">{copy.sortHighest}</option>
          </select>
        </div>
      </section>

      {/* 3. Reviews Feed */}
      <section className="space-y-4">
        {sorted.length === 0 && (
          <div className="p-8 text-center text-xs font-medium muted bg-[var(--store-surface)] rounded-xl border border-[var(--store-line)]">
            {copy.noReviews}
          </div>
        )}

        {visibleReviews.map((review) => (
          <article
            key={review.id}
            className="p-6 rounded-2xl bg-[var(--store-surface)] border border-[var(--store-line)] shadow-xs space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--store-line)] pb-3">
              <div className="flex items-center gap-2">
                <span className="text-amber-500 text-sm font-bold">
                  {"★".repeat(review.rating)}
                  {"☆".repeat(5 - review.rating)}
                </span>
                <span className="font-extrabold text-[var(--store-ink)] text-base">{review.displayName}</span>

                {review.verifiedBuyer ? (
                  <span className="bg-[var(--store-surface-muted)] text-[var(--forest)] text-xs font-semibold px-2.5 py-0.5 rounded-full border border-[var(--store-line)]">
                    {copy.verifiedBuyer}
                  </span>
                ) : (
                  <span className="bg-[var(--store-surface-muted)] muted text-xs font-medium px-2 py-0.5 rounded">
                    {copy.publicReview}
                  </span>
                )}
              </div>

              <span className="text-xs muted font-medium tabular-nums">
                 {formatStorefrontDate(dateKeyInTimezone(timezone, review.createdAt), locale)}
              </span>
            </div>

            <p className="text-sm text-[var(--store-ink)] leading-relaxed">
              &quot;{review.displayText}&quot;
            </p>

            {/* Seller Reply */}
            {review.sellerReplyText && (
              <div className="mt-3 p-4 rounded-xl bg-[var(--store-surface-muted)] border border-[var(--store-line)] text-xs space-y-1">
                <p className="font-extrabold text-[var(--forest)]">{copy.sellerReplyTitle}</p>
                <p className="text-[var(--store-ink)] font-medium italic">&quot;{review.sellerReplyText}&quot;</p>
              </div>
            )}
          </article>
        ))}

        {sorted.length > visibleCount && (
          <div className="pt-4 text-center space-y-2">
            <p className="text-xs font-semibold muted tabular-nums">
              {copy.showingCount(visibleCount, sorted.length)}
            </p>
            <button
              type="button"
              className="btn btn-accent text-white font-extrabold text-xs px-6 py-2.5 rounded-full shadow-xs transition-all cursor-pointer"
              onClick={() => setVisibleCount((prev) => prev + 10)}
            >
              {copy.loadMore}
            </button>
          </div>
        )}
      </section>

      {reviewModal}
    </div>
  );
}
