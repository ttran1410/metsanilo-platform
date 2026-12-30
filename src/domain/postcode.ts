import type { PhoneCountry } from "./phone-number";

/** The one rule for postcodes (#1172), for the forms and the server. */
export const hasFiveDigitPostcodes = (country: PhoneCountry) => country === "FI";
/** Longest postcode a form takes outside Finland, with its spaces and hyphens. */
export const POSTCODE_MAX_LENGTH = 20;

/** Outside Finland 3 to 10 letters and numbers, with spaces or hyphens between them. It does not check that the postcode exists. */
export const isPostcode = (text: string, country: PhoneCountry) => (hasFiveDigitPostcodes(country) ? /^\d{5}$/ : /^[A-Z\d](?:[ -]*[A-Z\d]){2,9}$/i).test(text.trim());
