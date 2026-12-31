import { addCalendarDays } from "@/lib/calendar-date";
import { TODAY_WORDS, TOMORROW_WORDS, WEEKDAYS } from "./words";

/** Numbers as words, also bent: "kymmenen litraa", "viiden litran". One is left out, because "one 10 litre bucket" is 10 litres. */
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  kaksi: 2, kahden: 2, kolme: 3, kolmen: 3, neljä: 4, neljän: 4, viisi: 5, viiden: 5, kuusi: 6, kuuden: 6, kymmenen: 10, kaksikymmentä: 20, kahdenkymmenen: 20, kolmekymmentä: 30, kolmenkymmenen: 30,
  two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
/** They say that there is more than one, or not a whole one, so the litres beside them are not the whole amount. */
const UNSURE = ["pari", "monta", "muutama", "muutaman", "useita", "useampi", "puoli", "puolitoista", "couple", "several", "many", "few", "half", "dozen"];

const LITRES = "(?:l|litra\\p{L}*|litre\\p{L}*|liter\\p{L}*)(?!\\p{L})";
const DIGIT_LITRES = new RegExp(`(?<![\\d.,])(\\d+(?:[.,]\\d+)?)[\\s-]*${LITRES}`, "gu");
const WORD_LITRES = new RegExp(`(?<!\\p{L})(${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})[\\s-]+${LITRES}`, "gu");

const MONTHS_FI = ["tammi", "helmi", "maalis", "huhti", "touko", "kesä", "heinä", "elo", "syys", "loka", "marras", "joulu"];
const MONTHS_EN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const EN = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)(?!\\p{L})";
const MONTH_WORD = new RegExp(`^(?:(?:${MONTHS_FI.join("|")})kuu\\p{L}*|${EN})$`, "u");
/** "5.8.", but not the time "klo 10.12". */
const NUMERIC_DATE = /(?<![\d.,])(?<!(?:klo|kello|at)\s*)(\d{1,2})\.\s?(\d{1,2})(?!\d)(?:\.\s?(\d{4})(?!\d))?\.?/gu;
const FINNISH_DATE = new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s*(${MONTHS_FI.join("|")})kuu\\p{L}*`, "gu");
const DAY_MONTH = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN}`, "gu");
const MONTH_DAY = new RegExp(`(?<!\\p{L})${EN}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d\\p{L}])`, "gu");
/** "5.-7.8." and "5. tai 6.8." name more than one day. */
const DATE_RANGE = /\d{1,2}\.(?:\d{1,2}\.?)?\s*(?:[-–]|tai|ja)\s*\d{1,2}\./u;
/** "Next Friday" can be this week's or the one after it. */
const NEXT_WEEK = /(?<!\p{L})(?:ensi|seuraava\p{L}*|viikon|next)(?!\p{L})/u;

export const isMonth = (word: string) => MONTH_WORD.test(word);
export const wordsOf = (text: string) => text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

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
  // The litres go first, so that "2.5 litres" is never the second of May.
  text = text.replace(DIGIT_LITRES, (_, number: string) => { amounts.add(Math.round(Number(number.replace(",", ".")) * 1000)); return " "; })
    .replace(WORD_LITRES, (_, word: string) => { amounts.add(NUMBER_WORDS[word] * 1000); return " "; });

  const range = DATE_RANGE.test(text);
  const take = (whole: string, day: string, month: number, year?: string) => {
    const date = dateOf(Number(day), month, year ? Number(year) : undefined, today);
    if (!date) return whole;
    dates.add(date);
    return " ";
  };
  const english = (month: string) => MONTHS_EN.indexOf(month.slice(0, 3)) + 1;
  text = text.replace(NUMERIC_DATE, (whole, day: string, month: string, year?: string) => take(whole, day, Number(month), year))
    .replace(FINNISH_DATE, (whole, day: string, month: string) => take(whole, day, MONTHS_FI.indexOf(month) + 1))
    .replace(DAY_MONTH, (whole, day: string, month: string) => take(whole, day, english(month)))
    .replace(MONTH_DAY, (whole, month: string, day: string) => take(whole, day, english(month)));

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
  const dayUnclear = days.length > 1 || range || (weekdays.length > 0 && !dates.size && NEXT_WEEK.test(text));

  // "Two 10 litre buckets" and "5-10 litres" leave a number over: the amount is not the one beside "litres".
  const more = words.some((word) => (/^\d/.test(word) && word !== "1") || word in NUMBER_WORDS || UNSURE.includes(word));
  const amountUnclear = amounts.size > 1 || (amounts.size === 1 && more);
  return {
    ...(amounts.size === 1 && !amountUnclear && { amountMl: [...amounts][0] }), amountUnclear,
    ...(days.length === 1 && !dayUnclear && { day: days[0] }), dayUnclear,
  };
}
