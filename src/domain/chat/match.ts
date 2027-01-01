import { addCalendarDays } from "@/lib/calendar-date";
import { isMonth, readNumbers } from "./read-numbers";
import { BERRY_SYNONYMS, CAREFUL, CHOOSE_DAY, CHOOSING, CLOCK, HELLO, OFF, OTHER_BERRIES, PERSON, PLAIN, RECIPE, THANKS, TODAY_WORDS, TOMORROW_WORDS, TOPICS, VAGUE, WEEKDAYS, type MatchKey, type TopicWords } from "./words";

const NOW = TOPICS.find(({ key }) => key === "now")!.words;

/** The words that staff added (#1206), by topic, also of the shop's own answers and of `off`. */
export type StaffWords = { topics: ReadonlyArray<{ key: MatchKey; words: readonly string[] }>; off: readonly string[] };
export const NO_STAFF_WORDS: StaffWords = { topics: [], off: [] };

/** A berry the shop lists, with the words that name it. */
export type BerryWords = { productId: string; words: string[] };

/** What a typed question is about. It never holds an answer. */
export type Match =
  | { kind: "topic"; key: MatchKey; productId?: string; date?: string; found: string[] }
  | { kind: "berry"; productId: string; found: string[] }
  /** `taught`: the options that only staff's words reached. `base`: what the question is about without them. */
  | { kind: "which"; options: MatchKey[]; productId?: string; date?: string; found: string[]; taught?: MatchKey[]; base?: Match }
  | { kind: "none"; guess?: MatchKey; found: string[] }
  | { kind: "careful" | "person" | "off" | "other" | "hello" | "thanks"; found: string[] };

type WordList = { fi: string[]; en: string[] };

export const clean = (text: string) => text.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** One letter wrong, missing, extra or swapped is still the same word. */
function near(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/** The word or phrase of `text` that `pattern` finds. A word longer than five letters may have one typing mistake. */
export function hit(pattern: string, text: string, words: string[]): string | null {
  const plain = pattern.replace(/^[!~=]/, "");
  const open = plain.endsWith("*"), stem = open ? plain.slice(0, -1) : plain;
  if (stem.includes(" ")) return ` ${text} `.includes(` ${stem}${open ? "" : " "}`) ? stem : null;
  const exact = words.find((word) => open ? word.startsWith(stem) : word === stem);
  if (exact) return exact;
  if (stem.length <= 5 || pattern.startsWith("=")) return null;
  return words.find((word) => near(open ? word.slice(0, stem.length) : word, stem) && (open || !(word.startsWith(stem) || stem.startsWith(word)))) ?? null;
}

/** Every single word of the lists. A phrase gives its words. */
const LIST_WORDS = [...TOPICS.flatMap((topic) => [...topic.words.fi, ...topic.words.en]), ...[CAREFUL, OFF, RECIPE, OTHER_BERRIES, PERSON, HELLO, THANKS].flatMap((list) => [...list.fi, ...list.en]), ...Object.values(BERRY_SYNONYMS).flat()]
  .flatMap((pattern) => pattern.replace(/^[!~=]/, "").split(" "))
  // "Make" of "cannot make it" is also a name, which a missed question must not keep.
  .filter((word) => word !== "make");

/** Whether the chat knows a word: an everyday word, a day, or a word of its lists or of a berry. A typing mistake does not count. */
export function knowsWord(word: string, berries: BerryWords[], staff = NO_STAFF_WORDS) {
  return PLAIN.has(word) || TODAY_WORDS.includes(word) || TOMORROW_WORDS.includes(word) || WEEKDAYS.fi.some((day) => word.startsWith(day)) || WEEKDAYS.en.includes(word)
    || [...LIST_WORDS, ...berries.flatMap((berry) => berry.words), ...[...staff.topics.flatMap((topic) => topic.words), ...staff.off].flatMap((pattern) => pattern.split(" "))].some((pattern) => pattern.endsWith("*") ? word.startsWith(pattern.slice(0, -1)) : word === pattern);
}

export const any = (list: WordList, text: string, words: string[]) => [...list.fi, ...list.en].map((pattern) => hit(pattern, text, words)).find(Boolean) ?? null;

/**
 * The words of a berry from its names in the shop: "Mustikka" gives `mustik*`, so mustikkaa and mustikoita fit.
 * Trailing vowels go, and a double consonant becomes one, because Finnish writes mustikka but mustikan.
 */
export function berryWords(product: { id: string; nameFi: string; nameEn: string }): BerryWords {
  const stems = [product.nameFi, product.nameEn].map((name) => clean(name).replace(/[aeiouyäö]+$/, "").replace(/(.)\1$/, "$1")).filter((stem) => stem.length >= 3);
  return { productId: product.id, words: [...new Set([...stems.map((stem) => `${stem}*`), ...stems.flatMap((stem) => BERRY_SYNONYMS[stem] ?? [])])] };
}

/** The day of a question: "5.8.", "lauantaina" or "tomorrow", counted from `today` in the shop's time zone. The first one when it names several. */
const findDay = (question: string, words: string[], today: string) => readNumbers(question, today).day ?? namedDay(words, today);

function namedDay(words: string[], today: string) {
  if (words.some((word) => TODAY_WORDS.includes(word))) return today;
  if (words.some((word) => TOMORROW_WORDS.includes(word))) return addCalendarDays(today, 1);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  for (let day = 0; day < 7; day++) {
    if (words.some((word) => word.startsWith(WEEKDAYS.fi[day]) || word === WEEKDAYS.en[day])) return addCalendarDays(today, (day - weekday + 7) % 7);
  }
  return undefined;
}

/** `all`: the points with the small words that alone decide nothing. */
type Score = { topic: TopicWords; score: number; all: number; found: string[] };

/**
 * Says which topic a typed question is about. `berries` are those the shop lists now. Staff's words only add an answer
 * (#1206): complaints and asking for a person stay with a person, and when the question fits another answer too, the
 * customer chooses. So no word that staff add can hide a price, a day or another fact.
 */
export function matchQuestion(question: string, berries: BerryWords[], today: string, staff = NO_STAFF_WORDS): Match {
  const base = matchBuiltIn(question, berries, today);
  const text = clean(question), words = text.split(" ").filter(Boolean);
  if (base.kind === "careful" || base.kind === "person") return base;
  const berry = berries.find((item) => item.words.some((pattern) => hit(pattern, text, words)));
  // A berry the shop began to sell later is a berry, whatever staff wrote before.
  const find = (patterns: readonly string[]) => [...new Set(patterns.map((pattern) => hit(pattern, text, words)))].filter((word): word is string => word !== null && !berry?.words.some((name) => hit(name, word, [word])));
  const hits = staff.topics.map(({ key, words: patterns }) => ({ key, found: find(patterns) })).filter(({ found }) => found.length > 0).sort((a, b) => b.found.length - a.found.length);
  if (!hits.length) {
    const off = base.kind === "none" && !berry ? find(staff.off) : [];
    return off.length ? { kind: "off", found: off } : base;
  }
  const best = hits.filter(({ found }) => found.length === hits[0].found.length).slice(0, 2);
  const taught = best.map(({ key }) => key);
  // A berry that is only named is not a question about it: "Säilyykö mustikka jääkaapissa?" With "onko" it is.
  const others: MatchKey[] = base.kind === "which" ? base.options : base.kind === "topic" ? [base.key] : base.kind === "berry" && any(NOW, text, words) ? ["days"] : [];
  if (others.some((key) => taught.includes(key))) return base;
  const options = [...taught, ...others].slice(0, 3);
  const about = { productId: berry?.productId, date: findDay(question, words, today), found: [...best.flatMap(({ found }) => found), ...base.found] };
  return options.length === 1 ? { kind: "topic", key: options[0], ...about } : { kind: "which", options, ...about, taught, base };
}

function matchBuiltIn(question: string, berries: BerryWords[], today: string): Match {
  const text = clean(question), words = text.split(" ").filter(Boolean);
  if (!words.length) return { kind: "none", found: [] };
  // "Pähkinäallergia" has the word inside.
  const careful = any(CAREFUL, text, words.filter((word) => !CHOOSING.test(word))) ?? words.find((word) => word.includes("allerg"));
  if (careful) return { kind: "careful", found: [careful] };
  if (CLOCK.test(text)) return { kind: "off", found: [text] };
  const berry = berries.find((item) => item.words.some((pattern) => hit(pattern, text, words)));
  const date = findDay(question, words, today);
  const scores: Score[] = TOPICS.map((topic) => {
    const found: string[] = [];
    let score = 0, strong = false;
    for (const pattern of [...topic.words.fi, ...topic.words.en]) {
      let word = hit(pattern, text, words);
      // "chanterelle" is one letter from "change", and "poimittu" (picked) from "toimit". A berry's name or a word of
      // picking is never a typing mistake for something else.
      const stem = pattern.replace(/^[!~=]|\*$/g, "");
      const typing = !!word && !stem.includes(" ") && !word.startsWith(stem);
      if (typing && ((word!.startsWith("poimi") && !stem.startsWith("poimi")) || berry?.words.some((name) => hit(name, word!, [word!])))) word = null;
      if (word && !found.includes(word)) {
        found.push(word);
        strong ||= !pattern.startsWith("~");
        score += pattern.startsWith("!") ? 4 : pattern.startsWith("~") ? 1 : 2;
      }
    }
    // Small words such as "onko" or "milloin" decide nothing alone, only together with a berry.
    return { topic, score: strong || berry ? score : 0, all: score, found };
  });
  // A date says when, not what: "Can I pick up on 5 August?" is about picking up. Alone or with a berry it asks for that day.
  const days = scores.find(({ topic }) => topic.key === "days")!;
  // "Thanks, see you on 5 August" asks nothing.
  const other = scores.some(({ topic, score }) => topic.key !== "days" && score >= 2) || (!berry && !days.all && any(THANKS, text, words));
  if (date && (namedDay(words, today) || !other)) {
    days.score = days.all + 2;
    days.found.push(date);
  }
  const choosing = any(CHOOSE_DAY, text, words);
  if (choosing && !scores.some(({ topic, score }) => !["days", "pickup", "reserve", "now"].includes(topic.key) && score >= 2)) {
    days.score += 4;
    days.found.push(choosing);
  }
  scores.sort((a, b) => b.score - a.score);
  const [first, second] = scores;

  const person = any(PERSON, text, words);
  if (person && first.score < 4) return { kind: "person", found: [person] };
  if (any(RECIPE, text, words) || words.some((word) => /piirak|resept/.test(word))) return { kind: "none", guess: "now", found: [] };
  const off = any(OFF, text, words);
  if (off && !berry && !scores.some((item) => item.score > 1 && (item.topic.key === "pickup" || item.topic.key === "delivery"))) return { kind: "off", found: [off] };
  if (!berry) {
    const other = any(OTHER_BERRIES, text, words);
    if (other) return { kind: "other", found: [other] };
  }
  if (first.score >= 2) {
    // "How much is a car?" has price words, but a car is nothing we know. Then say so and offer the topic as a button.
    const known = (word: string) => PLAIN.has(word) || /^\d+$/.test(word) || !!namedDay([word], today) || isMonth(word, !!date)
      || scores.some((item) => item.found.some((found) => found === word || (found.includes(" ") && found.split(" ").includes(word))));
    if (!berry && first.found.every((found) => VAGUE.test(found)) && words.some((word) => !known(word))) return { kind: "none", guess: first.topic.key, found: [] };
    // "I want to cancel my reservation" is about cancelling, never a choice between two answers.
    const tied = second && second.score === first.score;
    if (tied && [first.topic.key, second.topic.key].sort().join() === "change,mine") return { kind: "topic", key: "change", date, found: first.found };
    if (tied && !berry) return { kind: "which", options: scores.filter((item) => item.score === first.score).slice(0, 3).map((item) => item.topic.key), found: first.found };
    // "Onko mustikkaa?" is about that berry, not about the whole list. "Do you have bilberries on Friday?" is about that day.
    if (berry && first.topic.key === "now") return date ? { kind: "topic", key: "days", productId: berry.productId, date, found: first.found } : { kind: "berry", productId: berry.productId, found: first.found };
    return { kind: "topic", key: first.topic.key, productId: berry?.productId, date, found: first.found };
  }
  if (berry) return { kind: "berry", productId: berry.productId, found: [] };
  if (any(THANKS, text, words)) return { kind: "thanks", found: [] };
  if (any(HELLO, text, words) && words.length < 3) return { kind: "hello", found: [] };
  return { kind: "none", found: [] };
}
