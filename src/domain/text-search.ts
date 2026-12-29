import { or, sql, type SQL, type SQLWrapper } from "drizzle-orm";

/** The one text search of the admin lists (#721): capital letters do not matter, and `%`, `_` and `\` are ordinary characters. */

/** SQLite's `lower` and `like` know only A–Z. These are the other letters of Finnish names and their neighbours. */
const OTHER_LETTERS = [..."ÄÖÅÉÜÕŠŽÆØ"];
const lowered = (value: SQLWrapper) => OTHER_LETTERS.reduce((text, letter) => sql`replace(${text}, ${letter}, ${letter.toLowerCase()})`, sql`lower(${value})`);
const pattern = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

/** `0400 123 456`, `00358…` and `358…` find `+358400123456`: phone numbers are saved in the international form. */
export function phoneSearch(query: string) {
  const digits = query.replace(/[\s()-]/g, "");
  return /^\+?\d{3,}$/.test(digits) ? digits.replace(/^00/, "+").replace(/^0/, "+358") : null;
}

/** Any of the columns contains the text. Give a column with phone numbers as `phone` too. */
export function matchesText(query: string, columns: SQLWrapper[], phone?: SQLWrapper): SQL {
  const number = phone && phoneSearch(query);
  return or(
    ...columns.map((column) => sql`${lowered(column)} like ${pattern(query)} escape '\\'`),
    number ? sql`${phone} like ${pattern(number)} escape '\\'` : undefined,
  )!;
}

/** The same rule for rows that are already loaded. */
export function includesText(query: string, values: Array<string | null | undefined>, phone?: string | null) {
  const text = query.toLowerCase();
  const number = phoneSearch(query);
  return values.some((value) => value?.toLowerCase().includes(text)) || (number !== null && Boolean(phone?.includes(number)));
}
