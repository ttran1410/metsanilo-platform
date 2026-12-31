import { readPhone, type PhoneCountry } from "./phone-number";

/** What the last field of the review form can hold (#1216). The form checks with it and the server searches with it, so they never read it differently. It loads nothing else. */

const ORDER_NUMBER = /^#?[HR]-[\w-]+$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^[+\d\s().\/\p{Pd}\p{Cf}]+$/u;
const FACEBOOK_ADDRESS = /\b(?:facebook|fb)\.com\b/i;
/** Only an address that leads straight to somebody's page: two addresses that begin the same can be two people. Facebook's own pages stand in the same place as a username. */
const FACEBOOK_NAME = /\.com\/(?:profile\.php\?id=)?(?!(?:share|groups|pages|people|events|watch|photo|story|stories|permalink|profile|home|marketplace|messages|reel|me)(?:\.php)?(?:[/?#]|$))([\w.]+)\/?(?=[?#&]|$)/i;
const USERNAME = /^@?([\w.]{5,50})$/;

export type ReviewContactKind = "PHONE" | "EMAIL" | "FACEBOOK" | "ORDER_NUMBER";
export type ReviewContact = { by: ReviewContactKind; value: string };

/** Which kind of contact it is meant to be, also when it is written wrong. Null for a name. */
export function reviewContactKind(text: string): ReviewContactKind | null {
  if (ORDER_NUMBER.test(text)) return "ORDER_NUMBER";
  if (FACEBOOK_ADDRESS.test(text) && !text.includes("@")) return "FACEBOOK";
  if (text.includes("@") && !text.startsWith("@")) return "EMAIL";
  if (PHONE.test(text)) return "PHONE";
  return USERNAME.test(text) ? "FACEBOOK" : null;
}

/** The username or the numeric ID of a Facebook profile, in small letters. Null for a person's name and for an address without one. */
export function facebookUsername(profile: string | null | undefined) {
  const text = profile?.trim() ?? "";
  return (FACEBOOK_ADDRESS.test(text) ? FACEBOOK_NAME : USERNAME).exec(text)?.[1].toLowerCase() ?? null;
}

/** In one form, so that two ways to write the same contact are equal. Null when it is not a contact, such as a person's name. */
export function readReviewContact(typed: string | null | undefined, country: PhoneCountry): ReviewContact | null {
  const text = typed?.trim() ?? "";
  const by = reviewContactKind(text);
  const value = by === "ORDER_NUMBER" ? text.replace("#", "").toUpperCase()
    : by === "FACEBOOK" ? facebookUsername(text)
      : by === "EMAIL" ? EMAIL.test(text) && text.toLowerCase()
        : by === "PHONE" && readPhone(text, country).saved;
  return by && value ? { by, value } : null;
}

/** What is kept with the review: a phone number and an order number as orders save them, and everything else as it was typed. */
export function savedReviewContact(typed: string | null | undefined, country: PhoneCountry) {
  const contact = readReviewContact(typed, country);
  return contact?.by === "PHONE" || contact?.by === "ORDER_NUMBER" ? contact.value : typed?.trim() || null;
}
