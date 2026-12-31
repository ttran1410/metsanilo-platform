import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { chatDailyCounts, chatUnknownQuestions } from "@/db/schema";
import type { Locale } from "@/lib/format";
import { getPublicCatalog } from "../availability";
import { DomainError } from "../errors";
import { listPaymentMethods } from "../payment-methods";
import { findDefaultLocation, pickupDetails } from "../pickup-details";
import { countryOf } from "../shop-location";
import { listedProducts } from "../storefront-offer";
import { buildAnswer, buildStart, type ChatAnswer, type ChatFacts, type ChatOpening } from "./answer";
import { cleanQuestion } from "./clean";
import { berryWords, matchQuestion, type Match } from "./match";
import { TOPICS, type MatchKey, type TopicKey } from "./words";

export type { ChatAnswer, ChatBlock, ChatButton, BerryState, ChatOpening } from "./answer";
export type { TopicKey, MatchKey } from "./words";

/** The topics a button can ask for. */
export const MATCH_KEYS: readonly MatchKey[] = TOPICS.map((topic) => topic.key);
/** The topics an answer can have, so "Did this help?" can name them. */
export const ANSWER_TOPICS: readonly TopicKey[] = [...MATCH_KEYS.filter((key): key is Exclude<MatchKey, "mine" | "list"> => key !== "mine" && key !== "list"), "berry"];

/** A typed question, or a topic button with its berry. */
export type ChatQuestion = { locale: Locale } & ({ question: string } | { topic: MatchKey; productId?: string });

/** The shop as the chat reads it now. `chatOn` is checked only by the customers' routes. */
async function readShop(database: Database, locale: Locale) {
  const catalog = await getPublicCatalog(database);
  if (!catalog) throw new DomainError("NOT_FOUND", "Shop is not configured", 404);
  const { shop, today } = catalog;
  const facts: ChatFacts = {
    locale,
    today,
    paused: !shop.active,
    seasonOver: catalog.seasonOver,
    products: listedProducts(catalog, locale),
    pickup: pickupDetails(shop, await findDefaultLocation(database, shop.id, "PICKUP"), locale),
    contact: { phone: shop.contactPhone, email: shop.contactEmail, hours: shop.contactHours },
    paymentMethods: (await listPaymentMethods(database)).filter(({ enabled }) => enabled).map(({ method }) => method),
    waitingList: shop.waitingListVisible === true,
  };
  const berries = catalog.rows.map(({ product }) => product).filter((product, index, all) => all.findIndex((other) => other.id === product.id) === index).map(berryWords);
  return { shopId: shop.id, chatOn: shop.chatEnabled, writeToStaff: shop.chatStaffEnabled === true, country: countryOf(shop), today, facts, berries };
}

/** `preview`: staff trying a look see the chat also while it is off (#1200). */
async function readOpenShop(database: Database, locale: Locale, preview = false) {
  const shop = await readShop(database, locale);
  if (!shop.chatOn && !preview) throw new DomainError("CHAT_OFF", "The chat is turned off", 409);
  return shop;
}

function answer(input: ChatQuestion, { facts, berries, today }: Awaited<ReturnType<typeof readShop>>) {
  const match: Match = "question" in input
    ? matchQuestion(input.question, berries, today)
    : { kind: "topic", key: input.topic, productId: input.productId, found: [] };
  return { match, answer: buildAnswer(match, facts) };
}

/**
 * The website chat's answer (#1198): it finds the topic by word lists and builds the answer from the shop's own data at
 * this moment, read by the same functions as the shop pages. No AI, and it never starts an order. Counts nothing.
 */
export async function answerQuestion(database: Database, input: ChatQuestion): Promise<ChatAnswer> {
  return answer(input, await readShop(database, input.locale)).answer;
}

/** What the chat window shows first (#1199). Refused while the chat is off, except in a preview of a look (#1200). */
export async function chatStart(database: Database, locale: Locale, { preview = false } = {}): Promise<ChatOpening> {
  const { facts, writeToStaff, country } = await readOpenShop(database, locale, preview);
  // Staff trying a look see the form too, and it sends nothing (#1205).
  return { ...buildStart(facts), writeToStaff: writeToStaff || preview ? { country } : null };
}

/** What a question without a topic did: complaints and questions about one person all go to staff. */
const countedAs = (match: Match, topic: TopicKey | null) => topic ?? (match.kind === "topic" || match.kind === "careful" || match.kind === "person" ? "staff" : match.kind);

/**
 * A customer's question to the chat (#1199). It counts the question for the shop's day and its topic. A typed question the
 * chat did not understand is kept for staff, cleaned by `cleanQuestion`, unless nothing is left of it.
 */
export async function askChat(database: Database, input: ChatQuestion, { preview = false } = {}): Promise<ChatAnswer> {
  const shop = await readOpenShop(database, input.locale, preview);
  const { match, answer: reply } = answer(input, shop);
  // A preview of a look answers, also while the chat is off, and saves nothing (#1200).
  if (preview) return reply;
  await countDay(database, shop, countedAs(match, reply.topic), { asked: 1 });
  const missed = "question" in input && match.kind === "none" ? cleanQuestion(input.question, shop.berries) : "";
  if (missed) {
    // One statement, so two people asking at once add to one row.
    await database.insert(chatUnknownQuestions)
      .values({ id: randomUUID(), shopId: shop.shopId, language: input.locale, text: missed, firstDay: shop.today, lastAskedAt: new Date().toISOString() })
      .onConflictDoUpdate({ target: [chatUnknownQuestions.shopId, chatUnknownQuestions.language, chatUnknownQuestions.text], set: { count: sql`${chatUnknownQuestions.count} + 1`, lastAskedAt: new Date().toISOString() } });
  }
  return reply;
}

/** "Did this help?" for an answer of `topic` (#1199). Only counted, never tied to the question. */
export async function chatFeedback(database: Database, { locale, topic, helped }: { locale: Locale; topic: TopicKey; helped: boolean }) {
  if (!ANSWER_TOPICS.includes(topic)) throw new DomainError("VALIDATION_ERROR", "Unknown topic", 422, { topic: "INVALID" });
  await countDay(database, await readOpenShop(database, locale), topic, helped ? { helped: 1 } : { notHelped: 1 });
}

async function countDay(database: Database, { shopId, today }: { shopId: string; today: string }, topic: string, add: { asked?: number; helped?: number; notHelped?: number }) {
  const { asked = 0, helped = 0, notHelped = 0 } = add;
  await database.insert(chatDailyCounts)
    .values({ shopId, day: today, topic, asked, helped, notHelped })
    .onConflictDoUpdate({
      target: [chatDailyCounts.shopId, chatDailyCounts.day, chatDailyCounts.topic],
      set: { asked: sql`${chatDailyCounts.asked} + ${asked}`, helped: sql`${chatDailyCounts.helped} + ${helped}`, notHelped: sql`${chatDailyCounts.notHelped} + ${notHelped}` },
    });
}
