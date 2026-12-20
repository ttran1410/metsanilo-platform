import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewsHub, type PublishedReview } from "@/app/[locale]/reviews/reviews-hub";

const guest: PublishedReview = {
  id: "guest", displayName: "Guest", rating: 3, displayText: "Fresh berries",
  verifiedBuyer: false, verificationType: "UNVERIFIED",
  sellerReplyText: null, sellerRepliedAt: null, productId: null, createdAt: "2026-07-14",
};
const buyer: PublishedReview = {
  ...guest, id: "buyer", displayName: "Buyer", rating: 5,
  verifiedBuyer: true, verificationType: "DIGITAL_ORDER",
};

describe.each([
  ["en", "1 published review", "2 published reviews", "Public review", "Verified buyer"],
  ["fi", "1 julkaistu arvostelu", "2 julkaistua arvostelua", "Julkinen arvostelu", "Vahvistettu ostaja"],
] as const)("review summary in %s", (locale, singular, plural, publicLabel, verifiedLabel) => {
  it.each([
    { scenario: "guest only", reviews: [guest], average: 3 },
    { scenario: "verified buyer only", reviews: [buyer], average: 5 },
    { scenario: "mixed", reviews: [guest, buyer], average: 4 },
  ])(
    "distinguishes publication from verification for $scenario", ({ reviews, average }) => {
      const html = renderToStaticMarkup(
        <ReviewsHub locale={locale} initialReviews={reviews}
          rollup={{ reviewCount: reviews.length, ratingAvg: average, starDistribution: {} }} />,
      );
      expect(html).toContain(reviews.length === 1 ? singular : plural);
      expect(html.includes(publicLabel)).toBe(reviews.includes(guest));
      expect(html.includes(verifiedLabel)).toBe(reviews.includes(buyer));
      expect(html).toContain(locale === "en" ? `>${average}.0<` : `>${average},0<`);
      expect(html.match(/fill-current/g)).toHaveLength(average);
    },
  );
});

it.each([
  ["en", "No reviews yet", "Write a Review"],
  ["fi", "Ei vielä arvosteluja", "Kirjoita arvostelu"],
] as const)("invites the first review without showing a placeholder score in %s", (locale, title, action) => {
  const html = renderToStaticMarkup(
    <ReviewsHub locale={locale} initialReviews={[]}
      rollup={{ reviewCount: 0, ratingAvg: 5, starDistribution: {} }} />,
  );
  expect(html).toContain(title);
  expect(html).toContain(action);
  expect(html).not.toMatch(/5[.,]0|★|%|<select|recommended|suosittelee/i);
});
