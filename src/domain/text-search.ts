import { or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { phoneSearch, type PhoneCountry } from "./phone-number";

/** The one text search of the admin lists (#721): capital letters do not matter, and `%`, `_` and `\` are ordinary characters. */

/** SQLite's `lower` and `like` know only A–Z. These are the other letters of Finnish names and their neighbours. */
const OTHER_LETTERS = [..."ÄÖÅÉÜÕŠŽÆØ"];
const lowered = (value: SQLWrapper) => OTHER_LETTERS.reduce((text, letter) => sql`replace(${text}, ${letter}, ${letter.toLowerCase()})`, sql`lower(${value})`);
const pattern = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

/** Any of the columns contains the text. Give a column with phone numbers as `phone` too, with the shop's country. */
export function matchesText(query: string, columns: SQLWrapper[], phone?: { column: SQLWrapper; country: PhoneCountry }): SQL {
  const number = phone && phoneSearch(query, phone.country);
  return or(
    ...columns.map((column) => sql`${lowered(column)} like ${pattern(query)} escape '\\'`),
    number ? sql`${phone!.column} like ${pattern(number)} escape '\\'` : undefined,
  )!;
}

/** The same rule for rows that are already loaded. */
export function includesText(query: string, values: Array<string | null | undefined>, phone: { number: string | null | undefined; country: PhoneCountry }) {
  const text = query.toLowerCase();
  const number = phoneSearch(query, phone.country);
  return values.some((value) => value?.toLowerCase().includes(text)) || (number !== null && Boolean(phone.number?.includes(number)));
}
