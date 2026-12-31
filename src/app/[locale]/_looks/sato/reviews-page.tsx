import Link from "next/link";
import { formatDecimal } from "@/lib/format";
import { reviewWords } from "../../_shop/review-words";
import type { Look } from "../look";
import { Note } from "./contact";
import { Page } from "./frame";
import { Stars, reviewsWords } from "./reviews";
import { ReviewsList } from "./reviews-list";

const words = {
  fi: { label: "Asiakaskokemukset", title: "Aitoja kokemuksia Satakunnan tuoreista metsämarjoista.", none: { title: "Ei vielä arvosteluja", text: "Ensimmäinen arvostelu voi olla sinun." } },
  en: { label: "Customer experiences", title: "Genuine reviews from Satakunta fresh forest berries.", none: { title: "No reviews yet", text: "The first one could be yours." } },
};

export const ReviewsPage: Look["ReviewsPage"] = ({ locale, theme, shop, today, timezone, reviews, rollup: { ratingAvg, reviewCount, starDistribution } }) => {
  const t = words[locale];
  const { count, stars } = reviewsWords[locale];
  return <Page {...{ shop, today, locale, theme }} current="reviews"><main className="sato-width sato-all-reviews">
    <div className="sato-card sato-summary-card">
      <div>
        <p className="sato-label">{t.label}</p>
        <h1>{t.title}</h1>
        {reviewCount > 0 && <><p className="sato-average"><strong>{formatDecimal(ratingAvg, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</strong> / 5 <Stars rating={ratingAvg} /></p><p>{count(reviewCount)}</p></>}
        <Link className="sato-button" href={`/${locale}/reviews/write`} prefetch={false}>{reviewWords[locale].write}</Link>
      </div>
      {reviewCount > 0
        ? <ul className="sato-bars">{[5, 4, 3, 2, 1].map((rating) => {
            const number = starDistribution[String(rating)] ?? 0;
            return <li key={rating}><span aria-hidden="true">{rating} ★</span><span className="sr-only">{stars(rating)}: </span><i aria-hidden="true"><b style={{ width: `${number / reviewCount * 100}%` }} /></i><span>{number}</span></li>;
          })}</ul>
        : <Note {...t.none} />}
    </div>
    {reviews.length > 0 && <ReviewsList {...{ locale, timezone, reviews }} />}
  </main></Page>;
};
