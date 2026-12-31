import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, gte, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, chatDailyCounts, chatTopics, chatUnknownQuestions } from "@/db/schema";
import { subtractCalendarDays, type Locale } from "@/lib/format";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { CHAT_QUESTIONS_KEPT_DAYS } from "../customer-data-periods";
import { DomainError } from "../errors";
import { settingsConflict } from "../settings-conflict";
import { shopToday } from "../shop-time";
import { buildAnswer, LIVE_TOPICS, type ChatFacts } from "./answer";
import { clean, hit, knowsWord, matchQuestion, type BerryWords, type Match } from "./match";
import { answerFrom, readShop, type ChatShop } from "./shop";
import { OFF_KEY, readStaffTopics, staffWordsOf, toStaffTopic, type StaffTopic } from "./staff-topics";
import { CAREFUL, HELLO, OFF, PERSON, PLAIN, THANKS, TODAY_WORDS, TOMORROW_WORDS, TOPICS, WEEKDAYS, type MatchKey } from "./words";

/**
 * Staff manage the chat's answers (#1206). A live answer is always built from the shop's data: staff can add a sentence
 * after it, more words, or turn it off. Nothing here lets a typed price or a word take the place of a live fact.
 */

/** `live`: from the shop's data. `text`: a text in the code that staff may replace. `own`: made by staff. `off`: only words that are not about the shop. */
export type AnswerKind = "live" | "text" | "own" | "off";
type Texts = { fi: string; en: string };

export const MAX_OWN_ANSWERS = 50;
export const MAX_WORDS = 30;
export const MAX_ANSWER_LENGTH = 600;
export const MAX_SENTENCE_LENGTH = 300;
/** The days that "Asked" and "Helped" count. */
export const COUNTED_DAYS = 30;

const LOCALES = ["fi", "en"] as const;
const LANGUAGE = { fi: "Finnish", en: "English" } as const;
const FIELD = { question: { fi: "questionFi", en: "questionEn" }, answer: { fi: "answerFi", en: "answerEn" } } as const;
const BERRY: Texts = { fi: "Yksi marja", en: "One berry" };
const NOT_THE_SHOP: Texts = { fi: "Ei liity kauppaan", en: "Not about the shop" };

export type AnswerFields = { questionFi?: string; questionEn?: string; answerFi?: string; answerEn?: string; words?: string[]; enabled?: boolean };

const notFound = () => new DomainError("NOT_FOUND", "Answer not found", 404);
const wrong = (fields: Record<string, string>) => new DomainError("VALIDATION_ERROR", "Check the fields.", 422, fields);

function kindOf(key: string): AnswerKind | null {
  return key === OFF_KEY ? "off" : key.startsWith("custom:") ? "own" : LIVE_TOPICS.has(key) ? "live" : TOPICS.some((topic) => topic.key === key) ? "text" : null;
}
const builtIn = (key: string) => TOPICS.find((topic) => topic.key === key);
type Asked = Pick<StaffTopic, "question">;
const questionOf = (key: string, saved?: Asked): Texts =>
  key === OFF_KEY ? NOT_THE_SHOP : key === "berry" ? BERRY : builtIn(key)?.question ?? { fi: saved?.question.fi ?? "", en: saved?.question.en ?? "" };
/** What staff call an answer. An unfinished one may have only its Finnish question. */
const nameOf = (key: string, saved?: Asked) => { const { fi, en } = questionOf(key, saved); return en || fi; };
const plainWord = (pattern: string) => pattern.replace(/^[!~=]/, "");

/* ---------- words ---------- */

const leadsTo = (name: string) => (word: string) => `“${word}” already leads to “${name}”.`;

/** Why staff cannot use this word for `key`, or null. A word that leads elsewhere already would take that answer over. */
function wordProblem(pattern: string, key: string, berries: BerryWords[], saved: StaffTopic[]): string | null {
  const open = pattern.endsWith("*");
  const phrase = open ? pattern.slice(0, -1) : pattern;
  if (!/^[\p{L}\p{N}]+( [\p{L}\p{N}]+)*$/u.test(phrase) || !/\p{L}/u.test(phrase)) return `“${pattern}” is not a word. A star can only be at the end.`;
  if (phrase.length < (open ? 4 : 3)) return `“${pattern}” is too short. Write at least 3 letters, or 4 before a star.`;
  if (phrase.length > 40) return `“${pattern}” is too long.`;

  const lists: { patterns: readonly string[]; say: (word: string) => string; always?: true; common?: true }[] = [
    { patterns: [...CAREFUL.fi, ...CAREFUL.en, ...PERSON.fi, ...PERSON.en], say: (word) => `“${word}” always goes to a person.`, always: true },
    { patterns: berries.flatMap((berry) => berry.words), say: (word) => `“${word}” is the name of a berry.` },
    ...TOPICS.filter((topic) => topic.key !== key).map((topic) => ({ patterns: [...topic.words.fi, ...topic.words.en], say: leadsTo(topic.question.en) })),
    ...saved.filter((topic) => topic.key !== key).map((topic) => ({ patterns: topic.words, say: leadsTo(nameOf(topic.key, topic)) })),
    ...(key === OFF_KEY ? [] : [{ patterns: [...OFF.fi, ...OFF.en], say: leadsTo(NOT_THE_SHOP.en) }]),
    { patterns: [...PLAIN, ...HELLO.fi, ...HELLO.en, ...THANKS.fi, ...THANKS.en, ...TODAY_WORDS, ...TOMORROW_WORDS, ...WEEKDAYS.fi.map((day) => `${day}*`), ...WEEKDAYS.en], say: (word) => `“${word}” is too common to decide anything.`, common: true },
  ];
  const words = phrase.split(" ");
  const problems = words.map((word, index) => {
    const stem = open && index === words.length - 1;
    const list = lists.find(({ patterns }) => patterns.some((other) => {
      const single = plainWord(other), root = single.replace(/\*$/, "");
      if (single.includes(" ")) return words.length > 1 && hit(other, phrase, words) !== null;
      // Both ways: "hinta" is found by `hin*`, and `mak*` would find "maksaa".
      return hit(other, word, [word]) !== null || (stem && root.startsWith(word));
    }));
    return list && { text: list.say(word), always: list.always, common: list.common };
  });
  // A phrase needs one word of its own: "lahja kortti" may hold a known word, "mikä hinta" may not.
  return problems.find((problem) => problem?.always)?.text ?? (problems.every(Boolean) ? (problems.find((problem) => !problem?.common) ?? problems[0])!.text : null);
}

/** Lowercase and once each, as a customer's question is read. A star in the middle stays, so that it is refused. */
function readWords(words: string[]) {
  return [...new Set(words.map((typed) => {
    const word = typed.trim(), open = word.endsWith("*"), body = open ? word.slice(0, -1) : word;
    return body.includes("*") || !clean(body) ? word : `${clean(body)}${open ? "*" : ""}`;
  }).filter(Boolean))];
}

/* ---------- texts ---------- */

/** "47 €", "€47", "EUR 47", "47 e", "4,70 e/l", "5 euroa", "50 snt" and "47,-". */
const MONEY = /(?:€|\beur)\s*\d|\d\s*(?:€|eur|e(?![\p{L}\p{N}])|snt\b|sent|cent)|\d,-/iu;

function checked(kind: AnswerKind, key: string, next: StaffTopic, touched: AnswerFields, berries: BerryWords[], saved: StaffTopic[]) {
  const fields: Record<string, string> = {};
  const said = (locale: Locale) => next.answer[locale] ?? "";
  for (const locale of LOCALES) {
    const other = locale === "fi" ? "en" : "fi";
    const [question, answer] = [FIELD.question[locale], FIELD.answer[locale]];
    if (kind === "own") {
      const anything = next.question[other] || said(other);
      const missing = anything ? `Write this in ${LANGUAGE[locale]} too, or untick “The bot uses this answer”.` : "Fill this in.";
      if (next.enabled && !next.question[locale]) fields[question] = missing;
      if (next.enabled && !said(locale)) fields[answer] = missing;
    }
    if (kind === "live" && next.enabled && !said(locale) && said(other)) fields[answer] = `Write this in ${LANGUAGE[locale]} too, or leave both empty.`;
    if (kind === "text" && touched[answer]?.trim() === "") fields[answer] = "Write the answer, or use the original text.";
    if (said(locale).length > (kind === "live" ? MAX_SENTENCE_LENGTH : MAX_ANSWER_LENGTH)) fields[answer] = `Use at most ${kind === "live" ? MAX_SENTENCE_LENGTH : MAX_ANSWER_LENGTH} letters.`;
    const text = clean(said(locale));
    if (MONEY.test(said(locale)) && (kind === "live" || berries.some((berry) => berry.words.some((word) => hit(word, text, text.split(" ")))))) fields[answer] = "Do not write prices here. The bot takes them from Products.";
  }
  if (kind === "own" && !next.question.fi && !next.question.en && !fields.questionFi) fields.questionFi = "Fill this in.";
  if (kind === "own" && next.enabled && !next.words.length) fields.words = "Write at least one word that leads here.";
  if (touched.words) {
    const problem = next.words.length > MAX_WORDS ? `Use at most ${MAX_WORDS} words.` : next.words.map((word) => wordProblem(word, key, berries, saved)).find(Boolean);
    if (problem) fields.words = problem;
  }
  if (Object.keys(fields).length) throw wrong(fields);
}

const orNull = (text: string) => text.trim() || null;
const EMPTY = { question: { fi: null, en: null }, answer: { fi: null, en: null }, words: [], enabled: true, version: 0, updatedAt: "" };
const withFields = (before: StaffTopic, { questionFi, questionEn, answerFi, answerEn, words, enabled }: AnswerFields): StaffTopic => ({
  ...before,
  question: { fi: questionFi === undefined ? before.question.fi : orNull(questionFi), en: questionEn === undefined ? before.question.en : orNull(questionEn) },
  answer: { fi: answerFi === undefined ? before.answer.fi : orNull(answerFi), en: answerEn === undefined ? before.answer.en : orNull(answerEn) },
  words: words === undefined ? before.words : readWords(words),
  enabled: enabled ?? before.enabled,
});
const columnsOf = ({ question, answer, words, enabled }: StaffTopic) => ({ questionFi: question.fi, questionEn: question.en, answerFi: answer.fi, answerEn: answer.en, wordsJson: JSON.stringify(words), enabled });
const changedFields = (before: StaffTopic, after: StaffTopic) => {
  const [old, now] = [columnsOf(before), columnsOf(after)];
  return (Object.keys(old) as (keyof typeof old)[]).filter((field) => old[field] !== now[field]).map((field) => field === "wordsJson" ? "words" : field);
};

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The names of the changed fields, never a customer's question. */
async function audit(tx: Tx, context: AdminActionContext, action: string, entityId: string, details: Record<string, unknown>, now: string) {
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId: context.shop.id, actor: context.actor.id, action, entityType: action.split(".")[0], entityId, detailsJson: JSON.stringify(details), createdAt: now });
}

/** Refuses a save made on an older version, naming what changed since, who and when. */
async function stale(tx: Tx, shopId: string, key: string, expectedVersion: number) {
  const entries = await tx.select({ detailsJson: auditEntries.detailsJson }).from(auditEntries).where(and(eq(auditEntries.shopId, shopId), eq(auditEntries.entityType, "chat_answer"), eq(auditEntries.entityId, key)));
  const fields = entries.flatMap(({ detailsJson }) => { const { version, changedFields: names = [] } = JSON.parse(detailsJson) as { version?: number; changedFields?: string[] }; return (version ?? 0) > expectedVersion ? names : []; });
  return settingsConflict(tx, { shopId, entityType: "chat_answer", entityId: key, message: "Somebody else changed this answer.", changedFields: [...new Set(fields)] });
}

/** Saves the next version of an answer. Two people at once: only one write finds the version it was made on. */
async function save(tx: Tx, context: AdminActionContext, before: StaffTopic, after: StaffTopic, now: string) {
  const fields = changedFields(before, after);
  if (!fields.length) return;
  const row = { ...columnsOf(after), version: before.version + 1, updatedAt: now };
  const { rowsAffected } = before.version === 0
    ? await tx.insert(chatTopics).values({ shopId: context.shop.id, key: after.key, ...row, createdAt: now }).onConflictDoNothing()
    : await tx.update(chatTopics).set(row).where(and(eq(chatTopics.shopId, context.shop.id), eq(chatTopics.key, after.key), eq(chatTopics.version, before.version)));
  if (!rowsAffected) throw await stale(tx, context.shop.id, after.key, before.version);
  await audit(tx, context, "chat_answer.changed", after.key, { nameEn: nameOf(after.key, after), changedFields: fields, version: row.version }, now);
}

const find = (topics: StaffTopic[], key: string): StaffTopic => topics.find((topic) => topic.key === key) ?? { key, ...EMPTY };

/* ---------- reading ---------- */

function item(key: string, saved: StaffTopic | undefined, counts: ReadonlyMap<string, { asked: number; helped: number; notHelped: number }>) {
  const kind = kindOf(key)!;
  const definition = builtIn(key);
  const { asked = 0, helped = 0, notHelped = 0 } = counts.get(key) ?? {};
  const original = definition?.text ?? null;
  const answer = { fi: saved?.answer.fi ?? original?.fi ?? "", en: saved?.answer.en ?? original?.en ?? "" };
  const question = questionOf(key, saved);
  return {
    key, kind, question, answer,
    /** The text in the code, for "Use the original text". */
    original,
    changed: kind === "text" && !!(saved?.answer.fi ?? saved?.answer.en),
    /** Languages in which an own answer is not finished. */
    missing: kind === "own" ? LOCALES.filter((locale) => !question[locale] || !answer[locale]) : [],
    words: saved?.words ?? [],
    /** Both languages know some of the same words, such as "euro*". */
    knownWords: [...new Set((key === OFF_KEY ? [...OFF.fi, ...OFF.en] : definition ? [...definition.words.fi, ...definition.words.en] : []).map(plainWord))],
    enabled: saved?.enabled ?? true,
    /** 0 while nobody has changed it. */
    version: saved?.version ?? 0,
    asked, helped, notHelped,
  };
}
export type AnswerItem = ReturnType<typeof item>;

async function readCounts(database: Database, shopId: string) {
  const from = subtractCalendarDays(await shopToday(database, shopId), COUNTED_DAYS - 1);
  const total = (column: typeof chatDailyCounts.asked | typeof chatDailyCounts.helped | typeof chatDailyCounts.notHelped) => sql<number>`sum(${column})`.mapWith(Number);
  const rows = await database.select({ topic: chatDailyCounts.topic, asked: total(chatDailyCounts.asked), helped: total(chatDailyCounts.helped), notHelped: total(chatDailyCounts.notHelped) })
    .from(chatDailyCounts).where(and(eq(chatDailyCounts.shopId, shopId), gte(chatDailyCounts.day, from))).groupBy(chatDailyCounts.topic);
  return new Map(rows.map((row) => [row.topic, row]));
}

/** Every answer of the chat, also the turned-off and unfinished ones, in the order of the code and then the shop's own. */
export async function listAnswers(database: Database, context: AdminActionContext): Promise<AnswerItem[]> {
  assertAdminActionContext(context);
  const [saved, counts] = await Promise.all([readStaffTopics(database, context.shop.id), readCounts(database, context.shop.id)]);
  const keys = [...TOPICS.map((topic) => topic.key as string), "berry", ...saved.filter(({ key }) => key.startsWith("custom:")).map(({ key }) => key), OFF_KEY];
  return keys.map((key) => item(key, saved.find((topic) => topic.key === key), counts));
}

/** The facts with this answer turned on, so staff see what a turned-off one says too. */
function shown(key: string, { facts }: ChatShop) {
  const { staffAnswers = new Map() } = facts;
  const own = staffAnswers.get(key);
  const open: ChatFacts = own ? { ...facts, staffAnswers: new Map([...staffAnswers, [key, { ...own, enabled: true }]]) } : facts;
  // These two are about one berry: the first one that can be reserved now stands for the others.
  const productId = key === "days" || key === "berry" ? buildAnswer({ kind: "topic", key: "days", found: [] }, { ...facts, staffAnswers: undefined }).next.flatMap((button) => button.kind === "topic" && button.productId ? [button.productId] : [])[0] ?? facts.products[0]?.id : undefined;
  const match: Match = key === OFF_KEY ? { kind: "off", found: [] } : key === "berry" ? { kind: "berry", productId: productId ?? "", found: [] } : { kind: "topic", key: key as MatchKey, productId, found: [] };
  return buildAnswer(match, open).blocks;
}

/** One answer, with what customers read now in both languages. */
export async function getAnswer(database: Database, context: AdminActionContext, key: string) {
  assertAdminActionContext(context);
  const [saved, counts] = await Promise.all([readStaffTopics(database, context.shop.id), readCounts(database, context.shop.id)]);
  const topic = saved.find((other) => other.key === key);
  if (!kindOf(key) || (kindOf(key) === "own" && !topic)) throw notFound();
  const [fi, en] = await Promise.all(LOCALES.map((locale) => readShop(database, locale)));
  return { ...item(key, topic, counts), shown: { fi: shown(key, fi), en: shown(key, en) } };
}

/** What the bot would say. It counts nothing and keeps nothing, and it works while the chat is off. */
export async function tryQuestion(database: Database, context: AdminActionContext, { question, locale }: { question: string; locale: Locale }) {
  assertAdminActionContext(context);
  const shop = await readShop(database, locale);
  const { match, answer, key, turnedOff } = answerFrom(shop, { locale, question });
  return { answer, kind: match.kind, found: match.found, key, name: key && nameOf(key, shop.facts.staffAnswers?.get(key)), turnedOff };
}

/* ---------- changing ---------- */

/** An own answer. `idempotencyKey` becomes its ID, so a second try after a lost reply makes no second answer. */
export async function addAnswer(database: Database, context: AdminActionContext, input: AnswerFields & { idempotencyKey: string; unknownQuestionId?: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const { berries } = await readShop(database, "fi");
  const key = `custom:${input.idempotencyKey}`;
  await database.transaction(async (tx) => {
    const saved = await readStaffTopics(tx, shopId);
    const next = withFields({ key, ...EMPTY }, input);
    const prior = saved.find((topic) => topic.key === key);
    if (prior) {
      if (prior.version === 1 && !changedFields(prior, next).length) return;
      throw new DomainError("IDEMPOTENCY_CONFLICT", "This answer was saved already", 409);
    }
    checked("own", key, next, { ...input, words: input.words ?? [] }, berries, saved);
    if (saved.filter((topic) => topic.key.startsWith("custom:")).length >= MAX_OWN_ANSWERS) throw new DomainError("TOO_MANY_ANSWERS", `There can be at most ${MAX_OWN_ANSWERS} answers of your own. Delete one first.`, 409);
    const now = new Date().toISOString();
    await tx.insert(chatTopics).values({ shopId, key, ...columnsOf(next), createdAt: now, updatedAt: now });
    await audit(tx, context, "chat_answer.created", key, { nameEn: nameOf(key, next), version: 1 }, now);
    if (input.unknownQuestionId) await removeUnknown(tx, shopId, input.unknownQuestionId);
  });
  return getAnswer(database, context, key);
}

/** Changes the given fields. `original` takes staff's text away in both languages; their words and on or off stay. */
export async function changeAnswer(database: Database, context: AdminActionContext, key: string, { expectedVersion, original, ...input }: AnswerFields & { expectedVersion: number; original?: true }) {
  assertAdminActionContext(context);
  const kind = kindOf(key);
  if (!kind) throw notFound();
  const fixed = (Object.keys(input) as (keyof AnswerFields)[]).filter((field) => input[field] !== undefined
    && ((field.startsWith("question") && kind !== "own") || (kind === "off" && field !== "words") || (key === "berry" && field === "words")));
  if (fixed.length || (original && kind !== "text")) throw wrong(Object.fromEntries(fixed.map((field) => [field, "This cannot be changed."])));
  const { berries } = await readShop(database, "fi");
  await database.transaction(async (tx) => {
    const saved = await readStaffTopics(tx, context.shop.id);
    const before = find(saved, key);
    if (kind === "own" && before.version === 0) throw notFound();
    if (before.version !== expectedVersion) throw await stale(tx, context.shop.id, key, expectedVersion);
    const after = withFields(before, original ? { ...input, answerFi: "", answerEn: "" } : input);
    checked(kind, key, after, input, berries, saved);
    await save(tx, context, before, after, new Date().toISOString());
  });
  return getAnswer(database, context, key);
}

/** Only an own answer can go. What it counted stays until the counts are too old. */
export async function deleteAnswer(database: Database, context: AdminActionContext, key: string, expectedVersion: number) {
  assertAdminActionContext(context);
  if (kindOf(key) !== "own") throw notFound();
  await database.transaction(async (tx) => {
    const before = (await readStaffTopics(tx, context.shop.id)).find((topic) => topic.key === key);
    if (!before) throw notFound();
    const { rowsAffected } = await tx.delete(chatTopics).where(and(eq(chatTopics.shopId, context.shop.id), eq(chatTopics.key, key), eq(chatTopics.version, expectedVersion)));
    if (!rowsAffected) throw await stale(tx, context.shop.id, key, expectedVersion);
    await audit(tx, context, "chat_answer.deleted", key, { nameEn: nameOf(key, before) }, new Date().toISOString());
  });
}

/* ---------- questions the chat did not understand ---------- */

/** The newest days only: a question past its storage time is never shown, also before a cleanup deletes it (ADR-0025). */
const kept = (shopId: string, today: string) => and(eq(chatUnknownQuestions.shopId, shopId), gt(chatUnknownQuestions.firstDay, subtractCalendarDays(today, CHAT_QUESTIONS_KEPT_DAYS)));

/** For the menu (#1206). */
export async function countUnknownQuestions(database: Database, shopId: string) {
  return database.$count(chatUnknownQuestions, kept(shopId, await shopToday(database, shopId)));
}

export async function listUnknownQuestions(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const { berries, staffWords, today } = await readShop(database, "fi");
  const rows = await database.select().from(chatUnknownQuestions).where(kept(shopId, today)).orderBy(desc(chatUnknownQuestions.count), desc(chatUnknownQuestions.lastAskedAt), asc(chatUnknownQuestions.id));
  return rows.map(({ id, language, text, count, firstDay, lastAskedAt }) => ({
    id, language, text, count, firstDay, lastAskedAt,
    /** The words that could decide: those the chat does not know. */
    words: [...new Set(text.split(" "))].filter((word) => word.length >= 3 && !knowsWord(word, berries, staffWords)),
  }));
}

async function removeUnknown(tx: Tx, shopId: string, id: string) {
  return (await tx.delete(chatUnknownQuestions).where(and(eq(chatUnknownQuestions.shopId, shopId), eq(chatUnknownQuestions.id, id))).returning())[0];
}

/**
 * Teaches the chat words from a missed question, or ignores it. The question is deleted either way. Adding words needs no
 * version: they join what is there. `reached` says where the same question leads now.
 */
export async function answerUnknownQuestion(database: Database, context: AdminActionContext, id: string, input: { action: "IGNORE" } | { action: "TEACH"; key: string; words: string[] }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const { berries, today } = await readShop(database, "fi");
  return database.transaction(async (tx) => {
    const question = await removeUnknown(tx, shopId, id);
    if (!question) throw new DomainError("NOT_FOUND", "Somebody has already handled this question.", 404);
    const now = new Date().toISOString();
    if (input.action === "IGNORE") {
      await audit(tx, context, "chat_question.ignored", id, {}, now);
      return { reached: null, taught: false };
    }
    const kind = kindOf(input.key);
    const saved = await readStaffTopics(tx, shopId);
    const before = find(saved, input.key);
    if (!kind || input.key === "berry" || (kind === "own" && before.version === 0)) throw wrong({ key: "Choose an answer." });
    const added = readWords(input.words);
    if (!added.length) throw wrong({ words: "Choose at least one word." });
    const after = { ...before, words: [...new Set([...before.words, ...added])] };
    checked(kind, input.key, after, { words: after.words }, berries, saved);
    await save(tx, context, before, after, now);
    const topics = [...saved.filter(({ key }) => key !== input.key), after];
    const match = matchQuestion(question.text, berries, today, staffWordsOf(topics));
    const reached = match.kind === "topic" ? match.key : match.kind;
    return { reached: match.kind === "topic" ? nameOf(match.key, topics.find(({ key }) => key === match.key)) : null, taught: reached === input.key };
  });
}

/** The English name of each own answer, for what a customer asked before writing to staff (#1205). */
export async function ownAnswerNames(database: Pick<Database, "select">, shopId: string) {
  const rows = await database.select().from(chatTopics).where(eq(chatTopics.shopId, shopId));
  return new Map(rows.map(toStaffTopic).filter(({ key }) => key.startsWith("custom:")).map((topic) => [topic.key, nameOf(topic.key, topic)]));
}
