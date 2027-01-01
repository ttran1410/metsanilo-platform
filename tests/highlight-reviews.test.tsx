import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HighlightReviews, type FeaturedReviewItem } from "@/app/[locale]/_looks/classic/highlight-reviews";
import { ReviewsHub } from "@/app/[locale]/_looks/classic/reviews-hub";

const guest: FeaturedReviewItem = { id: "guest", displayName: "Guest", rating: 4, displayText: "Fresh berries", verifiedBuyer: false };
const buyer: FeaturedReviewItem = { ...guest, id: "buyer", displayName: "Buyer", verifiedBuyer: true };

describe.each([
  ["en", "Verified buyer", "Public review", "2 published reviews"],
  ["fi", "Vahvistettu ostaja", "Julkinen arvostelu", "2 julkaistua arvostelua"],
] as const)("review highlight cards in %s", (locale, verifiedLabel, publicLabel, count) => {
  it("shows the verified badge only on verified reviews and does not call the count verified", () => {
    const html = renderToStaticMarkup(
      <HighlightReviews locale={locale} reviews={[guest, buyer]} ratingAvg={4} reviewCount={2} />,
    );
    expect(html.match(new RegExp(verifiedLabel, "g"))).toHaveLength(1);
    expect(html.match(new RegExp(publicLabel, "g"))).toHaveLength(1);
    expect(html.indexOf(publicLabel)).toBeLessThan(html.indexOf(verifiedLabel));
    expect(html).toContain(count);
    expect(html).not.toMatch(/verified order|vahvistettu tilaus|reservations|varausta/i);
  });
});

it.each([[3.2, "★★★☆☆"], [3.5, "★★★★☆"], [4.4, "★★★★☆"], [4.92, "★★★★★"]])("fills the stars of an average of %s as the reviews page does (#749)", (ratingAvg, stars) => {
  const html = renderToStaticMarkup(<HighlightReviews locale="en" reviews={[{ ...guest, rating: 1 }]} ratingAvg={ratingAvg} reviewCount={2} />);
  expect(html.match(/[★☆]+/g)).toEqual([stars, "★☆☆☆☆"]);
  const hub = renderToStaticMarkup(<ReviewsHub locale="en" initialReviews={[]} rollup={{ reviewCount: 2, ratingAvg, starDistribution: {} }} timezone="Europe/Helsinki" />);
  expect(hub.match(/fill-current/g)).toHaveLength(stars.lastIndexOf("★") + 1);
});
