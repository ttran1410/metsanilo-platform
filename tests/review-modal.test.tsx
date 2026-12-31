import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewModal } from "@/app/[locale]/_looks/classic/review-modal";
import { initialReviewForm, reviewFormAfterClose } from "@/app/[locale]/_looks/classic/review-form-state";

it.each(["en", "fi"] as const)("keeps the %s review dialog scrollable within the overlay", (locale) => {
  const html = renderToStaticMarkup(<ReviewModal locale={locale} isOpen onClose={() => {}} />);
  const dialog = html.match(/<div [^>]*role="dialog"[^>]*>/)?.[0];
  expect(dialog).toContain("max-h-full");
  expect(dialog).toContain("overflow-y-auto");
});

describe("closing the review dialog", () => {
  const draft = {
    ...initialReviewForm,
    rating: 3,
    displayName: "Maija",
    isAnonymous: true,
    crmConsent: true,
    contact: "R-1234",
    reviewText: "Fresh berries and easy pickup.",
  };

  it("clears the confirmation and personal data after success", () => {
    const reopened = reviewFormAfterClose({ ...draft, submittedSuccess: true });
    expect(reopened).toEqual({
      rating: 5,
      displayName: "",
      isAnonymous: false,
      crmConsent: false,
      contact: "",
      reviewText: "",
      consent: true,
      errorMsg: "",
      submittedSuccess: false,
    });
  });

  it.each(["", "Please check publication consent.", "Submission failed"])(
    "preserves an unfinished review across dismissal (error %j)",
    (errorMsg) => {
      const unfinished = { ...draft, consent: false, errorMsg };
      expect(reviewFormAfterClose(unfinished)).toEqual(unfinished);
    },
  );
});
