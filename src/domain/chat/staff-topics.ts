import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { chatTopics } from "@/db/schema";
import type { StaffAnswer } from "./answer";
import type { StaffWords } from "./match";
import type { MatchKey } from "./words";

/** One row of `chat_topics`: what staff changed in an answer, or an answer of their own (#1206). */
export type StaffTopic = StaffAnswer & { key: string; words: string[]; version: number; updatedAt: string };

/** The key of words that are not about the shop. */
export const OFF_KEY = "off";
/** Matches the key of an own answer. */
export const CUSTOM_KEY = /^custom:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const toStaffTopic = (row: typeof chatTopics.$inferSelect): StaffTopic => ({
  key: row.key, enabled: row.enabled, version: row.version, updatedAt: row.updatedAt,
  question: { fi: row.questionFi, en: row.questionEn }, answer: { fi: row.answerFi, en: row.answerEn },
  words: JSON.parse(row.wordsJson) as string[],
});

/** Oldest first, so an own answer keeps its place in the list. */
export async function readStaffTopics(reader: Pick<Database, "select">, shopId: string): Promise<StaffTopic[]> {
  return (await reader.select().from(chatTopics).where(eq(chatTopics.shopId, shopId)).orderBy(chatTopics.createdAt, chatTopics.key)).map(toStaffTopic);
}

export const staffWordsOf = (topics: StaffTopic[]): StaffWords => ({
  topics: topics.filter(({ key, words }) => key !== OFF_KEY && words.length > 0).map(({ key, words }) => ({ key: key as MatchKey, words })),
  off: topics.find(({ key }) => key === OFF_KEY)?.words ?? [],
});
