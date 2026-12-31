import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HighlightReviews, type FeaturedReviewItem } from "@/app/[locale]/_looks/classic/highlight-reviews";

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
