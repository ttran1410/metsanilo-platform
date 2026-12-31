import { phoneSearch, readPhone, type PhoneCountry } from "./phone-number";

/** How a saved customer is found (#1174). The server chooses and sorts with it, and the forms mark what matched. It loads nothing else, so forms can use it too. */

export const CUSTOMER_SEARCH_FIELDS = ["name", "mobile", "email", "facebookProfile"] as const;
export type CustomerSearchField = typeof CUSTOMER_SEARCH_FIELDS[number];
/** What an order can reach a customer by. */
export const CONTACT_FIELDS = ["mobile", "email", "facebookProfile"] as const;
export type ContactField = typeof CONTACT_FIELDS[number];
export type SearchedCustomer = { name: string; secondNames?: string[]; mobile: string | null; email?: string | null; facebookProfile?: string | null };
/** What can match. Somebody who searches by name also searches the second names (#1175). */
const MATCHED_FIELDS = [...CUSTOMER_SEARCH_FIELDS, "secondNames"] as const;
export type CustomerMatchedField = typeof MATCHED_FIELDS[number];

/** Capital letters and the marks on letters do not matter: "makela" is "Mäkelä". */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** A phone number is one word, with its spaces. */
const wordsOf = (query: string, country: PhoneCountry) => phoneSearch(query, country) ? [query.trim()] : query.trim().split(/\s+/).filter(Boolean);

/** Suggestions start from two letters or three digits. */
export const isEnoughToSearch = (query: string) => /\p{L}/u.test(query) ? query.trim().length >= 2 : query.replace(/\D/g, "").length >= 3;

/** Where a word stands: 3 as a whole word, 2 at the start of one, 1 inside one. The best place counts. */
type Place = { rank: 1 | 2 | 3; at: number; length: number };
const isPartOfWord = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}]/u.test(character);

function placeInText(text: string, word: string): Place | null {
  const [searched, found] = [plain(text), plain(word)];
  let best: Place | null = null;
  for (let at = found ? searched.indexOf(found) : -1; at >= 0; at = searched.indexOf(found, at + 1)) {
    const rank = isPartOfWord(searched[at - 1]) ? 1 : isPartOfWord(searched[at + found.length]) ? 2 : 3;
    if (!best || rank > best.rank) best = { rank, at, length: found.length };
  }
  return best;
}

/** `040…`, `40…` and `+358 40…` are the start of the same number. */
function placeInPhone(mobile: string | null, word: string, country: PhoneCountry): Place | null {
  // A pasted number can have long dashes and invisible marks.
  if (!mobile || !/^[\d\s+().\/\p{Pd}\p{Cf}]+$/u.test(word)) return null;
  const number = phoneSearch(word, country);
  if (number?.startsWith("+") && mobile.startsWith(number)) return { rank: mobile === number ? 3 : 2, at: 0, length: number.length };
  const digits = word.replace(/\D/g, "");
  const at = digits ? mobile.indexOf(digits) : -1;
  if (at < 0) return null;
  const reading = readPhone(mobile, country);
  const starts = at === 1 || (reading.saved !== undefined && at === mobile.length - reading.national.length);
  return { rank: !starts ? 1 : at + digits.length === mobile.length ? 3 : 2, at, length: digits.length };
}

const placeIn = (customer: SearchedCustomer, field: CustomerMatchedField, word: string, country: PhoneCountry) =>
  field === "mobile" ? placeInPhone(customer.mobile, word, country) : placeInText(field === "secondNames" ? secondNamesText(customer) : customer[field] ?? "", word);

export const secondNamesText = ({ secondNames = [] }: Pick<SearchedCustomer, "secondNames">) => secondNames.join(", ");

const POINTS = { 1: 1, 2: 4, 3: 6 };
/** A match in the field somebody writes in beats the next better place in another field. */
const IN_USE = 4;

/** Null unless every word matches, in any order. `fields` are the ones that matched best. */
export function matchCustomer(query: string, customer: SearchedCustomer, country: PhoneCountry, inUse: CustomerSearchField) {
  const words = wordsOf(query, country);
  let score = 0;
  const fields = new Set<CustomerMatchedField>();
  for (const word of words) {
    let best = 0;
    let bestField: CustomerMatchedField = "name";
    for (const field of MATCHED_FIELDS) {
      const place = placeIn(customer, field, word, country);
      const points = place ? POINTS[place.rank] + ((field === "secondNames" ? "name" : field) === inUse ? IN_USE : 0) : 0;
      if (points > best) { best = points; bestField = field; }
    }
    if (best === 0) return null;
    score += best;
    fields.add(bestField);
  }
  return words.length > 0 ? { score, fields } : null;
}

/** For the customers list, which also looks in the note and has its own order. */
export function customerIncludes(query: string, customer: SearchedCustomer & { notes?: string | null }, country: PhoneCountry) {
  const { name, mobile, email, facebookProfile, notes } = customer;
  const text = [name, secondNamesText(customer), mobile, email, facebookProfile, notes].map((value) => value ?? "").join(" ");
  return wordsOf(query, country).every((word) => placeInText(text, word) || placeInPhone(mobile, word, country));
}

/** The text in parts, with what the query found in it marked. `phone` is the saved number when the text shows one. */
export function markMatches(query: string, text: string, country: PhoneCountry, phone?: string): Array<{ text: string; found: boolean }> {
  const letters = [...text.normalize("NFC")];
  // Where each searched character stands in the text: the spaces of a number are not searched.
  const origin = letters.flatMap((letter, index) => Array<number>(phone === undefined ? plain(letter).length : /[\d+]/.test(letter) ? 1 : 0).fill(index));
  const marked = new Set<number>();
  for (const word of wordsOf(query, country)) {
    const place = phone === undefined ? placeInText(text, word) : placeInPhone(phone, word, country);
    if (place) for (let index = origin[place.at]; index <= origin[place.at + place.length - 1]; index += 1) marked.add(index);
  }
  const parts: Array<{ text: string; found: boolean }> = [];
  for (const [index, letter] of letters.entries()) {
    const found = marked.has(index);
    const last = parts.at(-1);
    if (last?.found === found) last.text += letter; else parts.push({ text: letter, found });
  }
  return parts;
}

/** The one of the customer's names that was searched for: a second name when it matches better than the first one. */
export function searchedName(query: string, { name, secondNames = [] }: Pick<SearchedCustomer, "name" | "secondNames">, country: PhoneCountry) {
  const words = wordsOf(query, country);
  const score = (text: string) => words.reduce((sum, word) => sum + (placeInText(text, word)?.rank ?? 0), 0);
  return secondNames.reduce((best, other) => score(other) > score(best) ? other : best, name);
}

/** A name is on a customer once: capital letters, the marks on letters and extra spaces do not make another one. */
export function isSameName(one: string, other: string) {
  const comparable = (name: string) => plain(name).trim().replace(/\s+/g, " ");
  return comparable(one) === comparable(other);
}
export const MAX_SECOND_NAMES = 20;

const partsOf = (name: string) => plain(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Most likely one person: the same first name and surname, in any order. A first name alone says too little. */
export function isSameFullName(one: string, other: string) {
  const [parts, others] = [partsOf(one).sort(), partsOf(other).sort()];
  return parts.length >= 2 && parts.join(" ") === others.join(" ");
}

/** "Anna L." and "laine anna" are Anna Laine, "Sari" is not. */
export function nameFits(written: string, saved: string) {
  const savedParts = partsOf(saved);
  return partsOf(written).every((part) => savedParts.some((other) => other.startsWith(part)));
}
