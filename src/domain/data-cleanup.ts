import { randomUUID } from "node:crypto";
import { and, eq, inArray, lt, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, chatDailyCounts, chatUnknownQuestions, requestLimitKeys, requestLimits, waitingListEntries } from "@/db/schema";
import { env } from "@/lib/env";
import { addCalendarMonths, subtractCalendarDays } from "@/lib/format";
import { CHAT_COUNTS_KEPT_MONTHS, CHAT_QUESTIONS_KEPT_DAYS } from "./customer-data-periods";
import { countOldMessages, removeOldMessages } from "./inbox/retention";
import { shopToday } from "./shop-time";
import { expiredWaitingPlaces } from "./waiting-list";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Step = {
  /** How many are too old on `today`, the shop's date. */
  count: (database: Database, shopId: string, today: string) => Promise<number>;
  /** Deletes them and says how many. */
  remove: (tx: Transaction, shopId: string, today: string) => Promise<number>;
};

const oldRequestCounts = (shopId: string, today: string) => and(eq(requestLimits.shopId, shopId), lt(requestLimits.day, today));
const oldChatCounts = (shopId: string, today: string) => and(eq(chatDailyCounts.shopId, shopId), lte(chatDailyCounts.day, addCalendarMonths(today, -CHAT_COUNTS_KEPT_MONTHS)));
const oldChatQuestions = (shopId: string, today: string) => and(eq(chatUnknownQuestions.shopId, shopId), lte(chatUnknownQuestions.firstDay, subtractCalendarDays(today, CHAT_QUESTIONS_KEPT_DAYS)));

/**
 * What is deleted without anybody asking for it, and when it is too old (ADR-0025). A feature that stores something with an
 * end adds it here; the audit log and Settings then need its words too. Customers are not here: a person starts that (#1224).
 */
const STEPS = {
  requestCounts: {
    count: (database, shopId, today) => database.$count(requestLimits, oldRequestCounts(shopId, today)),
    remove: async (tx, shopId, today) => {
      const { rowsAffected } = await tx.delete(requestLimits).where(oldRequestCounts(shopId, today));
      await tx.delete(requestLimitKeys).where(and(eq(requestLimitKeys.shopId, shopId), lt(requestLimitKeys.day, today)));
      return rowsAffected;
    },
  },
  waitingPlaces: {
    count: async (database, shopId, today) => (await expiredWaitingPlaces(database, shopId, today)).length,
    remove: async (tx, shopId, today) => {
      const ids = await expiredWaitingPlaces(tx, shopId, today);
      return ids.length ? (await tx.delete(waitingListEntries).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.id, ids)))).rowsAffected : 0;
    },
  },
  inboxMessages: {
    count: countOldMessages,
    remove: removeOldMessages,
  },
  chatCounts: {
    count: (database, shopId, today) => database.$count(chatDailyCounts, oldChatCounts(shopId, today)),
    remove: async (tx, shopId, today) => (await tx.delete(chatDailyCounts).where(oldChatCounts(shopId, today))).rowsAffected,
  },
  chatQuestions: {
    count: (database, shopId, today) => database.$count(chatUnknownQuestions, oldChatQuestions(shopId, today)),
    remove: async (tx, shopId, today) => (await tx.delete(chatUnknownQuestions).where(oldChatQuestions(shopId, today))).rowsAffected,
  },
} satisfies Record<string, Step>;

export type CleanedKind = keyof typeof STEPS;
/** The last two are written by `forgetPlacesIn`, in the transaction that ends the harvest (#1209). */
export type CleanupStart = "DASHBOARD" | "WAITING_LIST" | "INBOX" | "SCRIPT" | "SEASON_COMPLETED" | "HARVEST_DELETED";
const KINDS = Object.keys(STEPS) as CleanedKind[];

/** Deletes what is too old in one transaction with its audit entry, so a run that stops can be started again (#1194). A trial run only counts. */
export async function cleanUpOldData(database: Database, startedBy: CleanupStart, { dryRun = false, now = new Date() } = {}): Promise<Record<CleanedKind, number>> {
  const { SHOP_ID } = env();
  const today = await shopToday(database, SHOP_ID, now);
  const each = async (work: (kind: CleanedKind) => Promise<number>) => {
    const numbers = {} as Record<CleanedKind, number>;
    for (const kind of KINDS) numbers[kind] = await work(kind);
    return numbers;
  };
  const found = await each((kind) => STEPS[kind].count(database, SHOP_ID, today));
  // The dashboard asks every 30 seconds, so nothing is locked when nothing is old.
  if (dryRun || KINDS.every((kind) => found[kind] === 0)) return found;
  return database.transaction(async (tx) => {
    const removed = await each((kind) => STEPS[kind].remove(tx, SHOP_ID, today));
    const counts = Object.fromEntries(Object.entries(removed).filter(([, number]) => number > 0));
    // Somebody else's run may have been first.
    if (Object.keys(counts).length === 0) return removed;
    const id = randomUUID();
    await tx.insert(auditEntries).values({ id, shopId: SHOP_ID, actor: "system", action: "data.cleaned_up", entityType: "data_cleanup", entityId: id, detailsJson: JSON.stringify({ startedBy, ...counts }), createdAt: now.toISOString() });
    return removed;
  });
}

let running: ReturnType<typeof cleanUpOldData> | undefined;
/**
 * The cleanup started by opening a page, because nothing runs on a schedule (ADR-0006, ADR-0025). One run for pages that
 * load together: on a local file a second one fails on the lock, and the driver then loses later writes without an error.
 */
export const cleanUpOnce = (database: Database, startedBy: "DASHBOARD" | "WAITING_LIST" | "INBOX") =>
  running ??= cleanUpOldData(database, startedBy).finally(() => { running = undefined; });
