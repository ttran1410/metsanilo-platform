import { CALLING_CODES, type PhoneCountry } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";

/** The countries to choose from, in the phone field and in Settings (#1157). */
export const COUNTRIES = Object.keys(CALLING_CODES) as PhoneCountry[];
/** Listed first. */
export const NEARBY: PhoneCountry[] = ["FI", "SE", "NO", "DK", "EE", "LV", "LT"];

const names: Partial<Record<Locale, Intl.DisplayNames>> = {};
export const countryName = (country: PhoneCountry, locale: Locale) => (names[locale] ??= new Intl.DisplayNames([locale === "fi" ? "fi" : "en-GB"], { type: "region" })).of(country) ?? country;
