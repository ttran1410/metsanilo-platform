import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { chatDailyCounts, chatUnknownQuestions } from "@/db/schema";
import type { Locale } from "@/lib/format";
import { DomainError } from "../errors";
import { buildStart, type ChatAnswer, type ChatOpening } from "./answer";
import { cleanQuestion } from "./clean";
import { replyTo, type ChatMessage } from "./reply";
import { answerFrom, readShop, type ChatQuestion } from "./shop";
import { TOPICS, type BuiltInKey, type TopicKey } from "./words";

export type { ChatAnswer, ChatBlock, ChatButton, BerryState, ChatOpening } from "./answer";
export type { TopicKey, MatchKey } from "./words";
export type { ChatQuestion } from "./shop";
export type { ChatMessage } from "./reply";
export type { OrderDraft, OrderNote, OrderTurn } from "./order";

/** The topics a button can ask for, besides the shop's own answers. */
export const MATCH_KEYS: readonly BuiltInKey[] = TOPICS.map((topic) => topic.key);
/** The topics an answer can have, so "Did this help?" can name them. */
export const ANSWER_TOPICS: readonly TopicKey[] = [...MATCH_KEYS.filter((key): key is Exclude<BuiltInKey, "mine" | "list"> => key !== "mine" && key !== "list"), "berry"];

/** `preview`: staff trying a look see the chat also while it is off (#1200). */
async function readOpenShop(database: Database, locale: Locale, preview = false) {
  const shop = await readShop(database, locale);
  if (!shop.chatOn && !preview) throw new DomainError("CHAT_OFF", "The chat is turned off", 409);
  // Every step of an order works in a preview too. The window sends no order from there, and the order's route has no preview (#1210).
  return { ...shop, ordersOn: shop.ordersOn || preview };
}

/**
 * The website chat's answer (#1198): it finds the topic by word lists and builds the answer from the shop's own data at
 * this moment, read by the same functions as the shop pages. No AI, and it never starts an order. Counts nothing.
 */
export async function answerQuestion(database: Database, input: ChatQuestion): Promise<ChatAnswer> {
  return answerFrom(await readShop(database, input.locale), input).answer;
}

/** What the chat window shows first (#1199). Refused while the chat is off, except in a preview of a look (#1200). */
export async function chatStart(database: Database, locale: Locale, { preview = false } = {}): Promise<ChatOpening> {
  const { facts, writeToStaff, country, promise } = await readOpenShop(database, locale, preview);
  // Staff trying a look see the form too, and it sends nothing (#1205).
  return { ...buildStart(facts), writeToStaff: writeToStaff || preview ? { country, promise } : null };
}

/**
 * A customer's question to the chat (#1199). It counts the question for the shop's day and its topic. A typed question the
 * chat did not understand is kept for staff, cleaned by `cleanQuestion`, unless nothing is left of it. A step of an order
 * (#1210) counts and keeps nothing.
 */
export async function askChat(database: Database, input: ChatMessage, { preview = false } = {}): Promise<ChatAnswer> {
  const shop = await readOpenShop(database, input.locale, preview);
  if ("draft" in input && !shop.ordersOn) throw new DomainError("CHAT_OFF", "Orders in the chat are turned off", 409);
  const { match, answer: reply, counted } = replyTo(shop, input);
  // A preview of a look answers, also while the chat is off, and saves nothing (#1200).
  if (preview || counted === null) return reply;
  await countDay(database, shop, counted, { asked: 1 });
  const missed = "question" in input && match?.kind === "none" ? cleanQuestion(input.question, shop.berries, shop.staffWords) : "";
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
  const shop = await readOpenShop(database, locale);
  if (!ANSWER_TOPICS.includes(topic) && !(topic.startsWith("custom:") && shop.facts.staffAnswers?.has(topic))) throw new DomainError("VALIDATION_ERROR", "Unknown topic", 422, { topic: "INVALID" });
  await countDay(database, shop, topic, helped ? { helped: 1 } : { notHelped: 1 });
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
