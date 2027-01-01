// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewsHub, type PublishedReview } from "@/app/[locale]/_looks/classic/reviews-hub";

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
          rollup={{ reviewCount: reviews.length, ratingAvg: average, starDistribution: {} }} timezone="Europe/Helsinki" />,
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
      rollup={{ reviewCount: 0, ratingAvg: 5, starDistribution: {} }} timezone="Europe/Helsinki" />,
  );
  expect(html).toContain(title);
  expect(html).toContain(action);
  expect(html).not.toMatch(/5[.,]0|★|%|<select|recommended|suosittelee/i);
});

it.each([
  ["Europe/Helsinki", "15 Jul 2026"],
  ["America/Los_Angeles", "14 Jul 2026"],
])("dates a review by the shop's day in %s (#1157)", (timezone, day) => {
  const html = renderToStaticMarkup(
    <ReviewsHub locale="en" initialReviews={[{ ...guest, createdAt: "2026-07-14T21:30:00.000Z" }]}
      rollup={{ reviewCount: 1, ratingAvg: 3, starDistribution: {} }} timezone={timezone} />,
  );
  expect(html).toContain(day);
});

it.each([
  ["en", "Sort by:", "Write a Review", ["1. Select Rating", "2. Your Name / Nickname (Public)", "3. Phone or Order Ref (For verification, kept private)", "4. Your Review"], "5/5 (Excellent!)", "2/5 (Fair)"],
  ["fi", "Järjestä:", "Kirjoita arvostelu", ["1. Valitse tähtiluokitus", "2. Nimesi / Nimimerkki (Julkaistaan)", "3. Puhelin tai tilausnumero (Vahvistusta varten, ei julkaista)", "4. Kokemuksesi"], "5/5 (Erinomainen!)", "2/5 (Välttävä)"],
] as const)("names every control and says which rating is chosen in %s (#748)", async (locale, sort, write, [rating, name, contact, text], five, two) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const labelled = (label: string) => [...container.querySelectorAll("label")].find((item) => item.textContent === label)?.control;
  const pressed = () => [...container.querySelectorAll("[role=group] [aria-pressed=true]")].map((star) => star.getAttribute("aria-label"));
  try {
    await act(async () => root.render(<ReviewsHub locale={locale} initialReviews={[guest]} rollup={{ reviewCount: 1, ratingAvg: 3, starDistribution: {} }} timezone="Europe/Helsinki" />));
    expect(labelled(sort)?.tagName).toBe("SELECT");
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === write)!.click());
    expect([name, contact, text].map((label) => labelled(label)?.tagName)).toEqual(["INPUT", "INPUT", "TEXTAREA"]);
    const stars = container.querySelector("[role=dialog] [role=group]")!;
    expect(document.getElementById(stars.getAttribute("aria-labelledby")!)!.textContent).toBe(rating);
    expect(pressed()).toEqual([five]);
    await act(async () => stars.querySelector<HTMLButtonElement>(`[aria-label="${two}"]`)!.click());
    expect(pressed()).toEqual([two]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
