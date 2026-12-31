import { addCalendarDays } from "@/lib/calendar-date";
import { TODAY_WORDS, TOMORROW_WORDS, WEEKDAYS } from "./words";

/** Numbers as words, also bent: "kymmenen litraa", "viiden litran". One is left out, because "one 10 litre bucket" is 10 litres. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  kaksi: 2, kahden: 2, kolme: 3, kolmen: 3, neljä: 4, neljän: 4, viisi: 5, viiden: 5, kuusi: 6, kuuden: 6, kymmenen: 10, kaksikymmentä: 20, kahdenkymmenen: 20, kolmekymmentä: 30, kolmenkymmenen: 30,
  two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
/** They say that there is more than one, or not a whole one, so the litres beside them are not the whole amount. */
const UNSURE = new Set("pari monta muutama muutaman useita useampi useamman useampaa puoli puolitoista sata sadan tuhat couple pair several many few half dozen hundred thousand buckets".split(" "));

const LITRES = "(?:l|litra\\p{L}*|litre\\p{L}*|liter\\p{L}*)(?!\\p{L})";
/** "10 l", "2,5 l", "1 010 l", and "1/2 l", which is no amount that is sure. */
const DIGIT_LITRES = new RegExp(`(?<![\\d.,/])(\\d+\\s*/\\s*\\d+|\\d{1,3}(?:[ \\u00a0]\\d{3})+|\\d+(?:[.,]\\d+)?)[\\s-]*${LITRES}`, "gu");
const WORD_LITRES = new RegExp(`(?<!\\p{L})(${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})[\\s-]+${LITRES}`, "gu");

const MONTHS_FI = ["tammi", "helmi", "maalis", "huhti", "touko", "kesä", "heinä", "elo", "syys", "loka", "marras", "joulu"];
const MONTHS_EN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "Joulukuusi" is a Christmas tree. */
const FI = `(${MONTHS_FI.join("|")})kuu(?!s[ei])\\p{L}*`;
const EN = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)(?!\\p{L})";
const MONTH_WORD = new RegExp(`^(?:${FI}|${EN})$`, "u");
const NUMERIC_DATE = /(?<![\d.,])(\d{1,2})\.\s?(\d{1,2})(?!\d)(?:\.\s?(\d{4})(?!\d))?(\.?)/gu;
const FINNISH_DATE = new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s*${FI}`, "gu");
const DAY_MONTH = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN}`, "gu");
const MONTH_DAY = new RegExp(`(?<!\\p{L})${EN}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d\\p{L}])`, "gu");

/** Prices and weights: "2.5 kg" is not the second of May. */
const NOT_A_DAY = /\d+(?:[.,]\d+)?\s*(?:kg|kilo\p{L}*|g|gram\p{L}*|€|eur\p{L}*|e|%)(?!\p{L})/gu;
/** "klo 10.12", "klo 16-18", "at about 10.10", "noin 9.10", "9:30", "4 pm". */
const TIMES = /(?<!\p{L})(?:klo|kello)\.?\s*(?:n\.?|noin)?\s*\d{1,2}(?:[.:]\d{2})?(?:\s*[-–]\s*\d{1,2}(?:[.:]\d{2})?)?(?!\d)|(?<!\p{L})at\s+(?:about\s+|around\s+)?\d{1,2}(?:[.:]\d{2})?(?!\d|\.\d)|(?<!\p{L})(?:noin|about|around)\s+\d{1,2}[.:]\d{2}(?!\d)|(?<!\d)\d{1,2}:\d{2}(?!\d)|(?<!\d)\d{1,2}\s?[ap]m(?!\p{L})/gu;
/** Phone numbers and postal codes. */
const CONTACT = /(?<![\d\p{L}])(?:\+|0)\d[\d\s-]{4,}\d|(?<!\d)\d{5}(?!\d)/gu;

/** The end of a date, after its day: "8.", "elokuuta" or "August". */
const MONTH_AFTER = `(?:\\.|\\.?\\s*${FI}|(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN})`;
/** "5.-7.8.", "5-7 August", "August 5-7" and "5. tai 6.8." name more than one day. */
const BETWEEN = "\\s*(?:[-–]|tai|ja|or|and|to)\\s*";
const DATE_RANGE = new RegExp(`(?<![\\d.,])\\d{1,2}\\.?(?:\\s?\\d{1,2}\\.?)?${BETWEEN}\\d{1,2}${MONTH_AFTER}|(?<!\\p{L})${EN}\\s+\\d{1,2}(?:st|nd|rd|th)?${BETWEEN}\\d{1,2}(?!\\d)`, "u");
/** "Torstain jälkeen" and "before 5 August" name a day that the customer does not mean. */
const A_DAY = `(?:(?:${WEEKDAYS.fi.join("|")})\\p{L}*|(?:${[...WEEKDAYS.en, ...TODAY_WORDS, ...TOMORROW_WORDS].join("|")})(?!\\p{L})|\\d{1,2}${MONTH_AFTER}|${EN}\\s+\\d)`;
const BESIDE_DAY = new RegExp(`(?<!\\p{L})(?:ennen|paitsi|after|before|except|but|from|until|by)\\s+(?:on\\s+|the\\s+)?${A_DAY}|(?:${A_DAY}|\\d\\.)\\s*(?:jälkeen|mennessä|alkaen|lähtien|asti|saakka)(?!\\p{L})`, "u");
/** "Next Friday" can be this week's or the one after it. */
const NEXT_WEEK = /(?<!\p{L})(?:ensi|seuraava\p{L}*|viikon|next)(?!\p{L})/u;

/** A short name, such as "Jan", is a month only beside a day. */
export const isMonth = (word: string, dated: boolean) => MONTH_WORD.test(word) && (dated || word.length > 3);
export const wordsOf = (text: string) => text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The litres when the whole answer is one number: "40", "10.", "2,5" or "kymmenen kiitos". */
export function bareLitres(question: string) {
  const text = question.toLowerCase().normalize("NFC").replace(/(?<!\p{L})(?:kiitos|please|thanks|thank you)(?!\p{L})/gu, "").replace(/^[\s,]+|[\s,.!]+$/gu, "");
  return /^\d{1,4}(?:[.,]5)?$/.test(text) ? Number(text.replace(",", ".")) : Object.hasOwn(NUMBER_WORDS, text) ? NUMBER_WORDS[text] : undefined;
}

/** The next such day from `today` on, or undefined when the calendar has none, such as 31.2. */
function dateOf(day: number, month: number, year: number | undefined, today: string) {
  const first = Number(today.slice(0, 4));
  for (const candidate of year ? [year] : [first, first + 1]) {
    const date = `${candidate}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const real = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date) continue;
    if (year || date >= today) return date;
  }
  return undefined;
}

/** `unclear`: the words name an amount or a day, but not one that is sure, so the chat asks for it. */
export type ReadNumbers = { amountMl?: number; amountUnclear: boolean; day?: string; dayUnclear: boolean };

/** The litres and the day that a sentence names, never a guess (#1210). `today` is the shop's day. */
export function readNumbers(question: string, today: string): ReadNumbers {
  const amounts = new Set<number>(), dates = new Set<string>();
  let text = question.toLowerCase().normalize("NFC");
  // The litres go first, so that "2.5 litres" is never the second of May. A ";" keeps the words around them apart.
  text = text.replace(DIGIT_LITRES, (_, number: string) => { amounts.add(Math.round(Number(number.replace(/\s/g, "").replace(",", ".")) * 1000)); return " ; "; })
    .replace(WORD_LITRES, (_, word: string) => { amounts.add(NUMBER_WORDS[word] * 1000); return " ; "; })
    .replace(NOT_A_DAY, " ; ").replace(TIMES, " ; ");

  const notThatDay = DATE_RANGE.test(text) || BESIDE_DAY.test(text);
  const take = (whole: string, day: string, month: number, year?: string) => {
    const date = dateOf(Number(day), month, year ? Number(year) : undefined, today);
    if (!date) return whole;
    dates.add(date);
    return " ";
  };
  const english = (month: string) => MONTHS_EN.indexOf(month.slice(0, 3)) + 1;
  // "9.10" is a time as often as a day. "9.10." and "24.12" are days.
  text = text.replace(NUMERIC_DATE, (whole, day: string, month: string, year: string | undefined, dot: string) => month.length === 2 && !year && !dot && Number(day) < 24 ? " ; " : take(whole, day, Number(month), year))
    .replace(FINNISH_DATE, (whole, day: string, month: string) => take(whole, day, MONTHS_FI.indexOf(month) + 1))
    .replace(DAY_MONTH, (whole, day: string, month: string) => take(whole, day, english(month)))
    .replace(MONTH_DAY, (whole, month: string, day: string) => take(whole, day, english(month)))
    .replace(CONTACT, " ; ");

  const words = wordsOf(text);
  const near = new Set<string>();
  const afterTomorrow = words.some((word) => word.startsWith("ylihuomen") || word.startsWith("ylihuomis")) || words.join(" ").includes("day after tomorrow");
  if (afterTomorrow) near.add(addCalendarDays(today, 2));
  else if (words.some((word) => TOMORROW_WORDS.includes(word))) near.add(addCalendarDays(today, 1));
  if (words.some((word) => TODAY_WORDS.includes(word))) near.add(today);
  const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((day) => words.some((word) => word.startsWith(WEEKDAYS.fi[day]) || word === WEEKDAYS.en[day]));
  // "Thursday 12.8." is that date, not also this week's Thursday.
  const [date] = dates;
  if (!(dates.size === 1 && weekdays.every((day) => day === weekdayOf(date)))) weekdays.forEach((day) => near.add(addCalendarDays(today, (day - weekdayOf(today) + 7) % 7)));
  const days = [...new Set([...dates, ...near])];
  const dayUnclear = days.length > 1 || (notThatDay && !afterTomorrow) || (weekdays.length > 0 && !dates.size && NEXT_WEEK.test(text));

  // "Two 10 litre buckets", "10 l x2" and "5-10 litres" leave a number over: the amount is not the one beside "litres".
  const more = words.some((word) => (/^x?\d/.test(word) && word !== "1") || Object.hasOwn(NUMBER_WORDS, word) || UNSURE.has(word) || word.startsWith("ämpärei"));
  const amountUnclear = amounts.size > 1 || (amounts.size === 1 && (more || Number.isNaN([...amounts][0])));
  return {
    ...(amounts.size === 1 && !amountUnclear && { amountMl: [...amounts][0] }), amountUnclear,
    ...(days.length === 1 && !dayUnclear && { day: days[0] }), dayUnclear,
  };
}
