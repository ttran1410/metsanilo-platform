import { readPhone, type PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";
import { phoneProblemText } from "../../phone-text";
import { validEmail } from "./order-form-validation";
import { reviewWords } from "./review-words";

export const emptyReview = { rating: 0, text: "", name: "", withoutName: false, contact: "" };
export type ReviewValues = typeof emptyReview;
export type ReviewField = "rating" | "text" | "name" | "contact";

const ORDER_NUMBER = /^#?[HR]-[\w-]+$/i;
const FACEBOOK_ADDRESS = /\b(?:facebook|fb)\.com\b/i;
/** Pages of Facebook that name no person come after the address in the place of a username. */
const FACEBOOK_NAME = /\.com\/(?:profile\.php\?id=)?(?!(?:share|groups|pages|people|events|watch|photo|story|permalink|profile)(?:\.php)?(?:[/?]|$))[\w.]+/i;
const PHONE = /^[+\d\s().\/\p{Pd}\p{Cf}]+$/u;
const USERNAME = /^@?[\w.]{5,50}$/;

/** What is wrong with how the last field is written. It never says whether an order was found. */
function contactProblem(contact: string, locale: Locale, country: PhoneCountry) {
  const t = reviewWords[locale];
  if (!contact || ORDER_NUMBER.test(contact)) return undefined;
  if (FACEBOOK_ADDRESS.test(contact) && !contact.includes("@")) return FACEBOOK_NAME.test(contact) ? undefined : t.noFacebookName;
  if (contact.includes("@") && !contact.startsWith("@")) return validEmail(contact) ? undefined : t.checkEmail;
  if (PHONE.test(contact)) {
    const { problem } = readPhone(contact, country);
    return problem && phoneProblemText[locale][problem];
  }
  return USERNAME.test(contact) ? undefined : t.onlyName;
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

/** The way orders save them, because the shop compares letter by letter: "040 555 0116" is "+358405550116", and "#r-1a2b" is "R-1A2B". */
function savedContact(typed: string, country: PhoneCountry) {
  if (ORDER_NUMBER.test(typed)) return typed.replace("#", "").toUpperCase();
  return (PHONE.test(typed) && readPhone(typed, country).saved) || typed || undefined;
}

/** What is sent. Without a name, what was typed as one stays in the browser. */
export function reviewPayload({ rating, text, name, withoutName, contact }: ReviewValues, locale: Locale, country: PhoneCountry) {
  return {
    rating, reviewText: text.trim(), locale,
    ...withoutName ? { isAnonymous: true } : { displayName: name.trim() },
    contact: savedContact(contact.trim(), country),
    // Sending the review is the permission: the sentence above the button says so.
    publicationAcknowledgement: true,
  };
}
