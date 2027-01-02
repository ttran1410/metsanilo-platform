import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { shops } from "@/db/schema";
import { DomainError } from "./errors";
import { CALLING_CODES, isPhoneCountry, type PhoneCountry } from "./phone-number";

/** Where the shop is, as set in Settings (#1157): what its phone numbers, addresses, dates and times start from. */
export type ShopLocation = { country: PhoneCountry; /** Empty for none. */ usualCity: string; timezone: string; /** The shop's own number, for the ready messages (#1376). */ phone?: string };

export async function shopLocation(database: Pick<Database, "select">, shopId: string): Promise<ShopLocation> {
  const [shop] = await database.select({ country: shops.country, usualCity: shops.usualCity, timezone: shops.timezone, contactPhone: shops.contactPhone }).from(shops).where(eq(shops.id, shopId));
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const { contactPhone, ...location } = shop;
  return { ...location, country: countryOf(shop), phone: contactPhone ?? "" };
}

/** The country of a phone number without a code. The settings accept only countries that have one. */
export const countryOf = ({ country }: { country: string }): PhoneCountry => isPhoneCountry(country) ? country : "FI";
export const shopCountry = async (database: Pick<Database, "select">, shopId: string) => (await shopLocation(database, shopId)).country;

/** Places without a time zone of their own in the data, and the country whose clock they keep. */
const CLOCK_OF: Partial<Record<PhoneCountry, PhoneCountry>> = { XK: "RS", AC: "SH", TA: "SH" };

/** Where most people live, for countries whose zones start with another one in alphabetical order, such as the Azores for Portugal. */
const MAIN_ZONE: Partial<Record<PhoneCountry, string>> = {
  ES: "Europe/Madrid", PT: "Europe/Lisbon", CY: "Asia/Nicosia", RU: "Europe/Moscow", US: "America/New_York", CA: "America/Toronto", MX: "America/Mexico_City", BR: "America/Sao_Paulo", AR: "America/Buenos_Aires", CL: "America/Santiago",
  AU: "Australia/Sydney", MN: "Asia/Ulaanbaatar", UZ: "Asia/Tashkent", PG: "Pacific/Port_Moresby",
};

/** The time zones of a country, the main one first. Node knows them; not every browser does, so the settings page gets them from here. */
export function countryTimeZones(country: PhoneCountry): string[] {
  const locale = new Intl.Locale(`und-${CLOCK_OF[country] ?? country}`) as Intl.Locale & { getTimeZones?: () => string[] | undefined };
  const zones = locale.getTimeZones?.() ?? [];
  return [...zones.filter((zone) => zone === MAIN_ZONE[country]), ...zones.filter((zone) => zone !== MAIN_ZONE[country])];
}
export const allTimeZones = () => Object.fromEntries(Object.keys(CALLING_CODES).map((country) => [country, countryTimeZones(country as PhoneCountry)])) as Record<PhoneCountry, string[]>;
