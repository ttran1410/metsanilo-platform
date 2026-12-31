import { readPhone, type PhoneCountry } from "@/domain/phone-number";
import { facebookUsername, reviewContactKind, savedReviewContact } from "@/domain/review-contact";
import type { Locale } from "@/lib/format";
import { phoneProblemText } from "../../phone-text";
import { validEmail } from "./order-form-validation";
import { reviewWords } from "./review-words";

export const emptyReview = { rating: 0, text: "", name: "", withoutName: false, contact: "" };
export type ReviewValues = typeof emptyReview;
export type ReviewField = "rating" | "text" | "name" | "contact";

/** What is wrong with how the last field is written. It never says whether an order was found. */
function contactProblem(contact: string, locale: Locale, country: PhoneCountry) {
  const t = reviewWords[locale];
  if (!contact) return undefined;
  const kind = reviewContactKind(contact);
  if (kind === "FACEBOOK") return facebookUsername(contact) ? undefined : t.noFacebookName;
  if (kind === "EMAIL") return validEmail(contact) ? undefined : t.checkEmail;
  if (kind === "PHONE") {
    const { problem } = readPhone(contact, country);
    return problem && phoneProblemText[locale][problem];
  }
  return kind ? undefined : t.onlyName;
}

/** In the order of the form, because the first one gets the focus. */
export function validateReview({ rating, text, name, withoutName, contact }: ReviewValues, locale: Locale, country: PhoneCountry) {
  const t = reviewWords[locale];
  const errors: Partial<Record<ReviewField, string>> = {};
  if (rating < 1 || rating > 5) errors.rating = t.chooseRating;
  if (text.trim().length < 10) errors.text = t.textTooShort;
  if (!withoutName && name.trim().length < 2) errors.name = t.enterName;
  const problem = contactProblem(contact.trim(), locale, country);
  if (problem) errors.contact = `${problem} ${t.orEmpty}`;
  return errors;
}

/** What is sent. Without a name, what was typed as one stays in the browser. */
export function reviewPayload({ rating, text, name, withoutName, contact }: ReviewValues, locale: Locale, country: PhoneCountry) {
  return {
    rating, reviewText: text.trim(), locale,
    ...withoutName ? { isAnonymous: true } : { displayName: name.trim() },
    contact: savedReviewContact(contact, country) ?? undefined,
    // Sending the review is the permission: the sentence above the button says so.
    publicationAcknowledgement: true,
  };
}
