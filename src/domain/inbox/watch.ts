import { and, eq, lt } from "drizzle-orm";
import type { Database } from "@/db/client";
import { inboxWatch, users } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { DomainError } from "../errors";
import { shopToday } from "../shop-time";

/**
 * "I'm watching today" (#1202): one person watches the chat on each day of the shop. The person is always the one logged
 * in, never a name from the page. Watching locks nothing: everybody who may answer still can.
 */

export type Watcher = { userId: string; name: string | null; since: string } | null;

/** Who watches on `today`, the shop's date. */
export async function todaysWatcher(reader: Pick<Database, "select">, shopId: string, today: string): Promise<Watcher> {
  const [row] = await reader.select({ userId: inboxWatch.userId, name: users.displayName, since: inboxWatch.createdAt }).from(inboxWatch)
    .innerJoin(users, eq(users.id, inboxWatch.userId))
    .where(and(eq(inboxWatch.shopId, shopId), eq(inboxWatch.date, today)));
  return row ?? null;
}

const changed = (watcher: Watcher) => new DomainError("WATCH_CHANGED", "Somebody else changed who watches today", 409, undefined, { watcher });

/**
 * The person watches today. `shown` is who the page showed: nobody for "I'm watching today", a colleague for "Take over".
 * When that is no longer so, nothing changes and the answer names who watches now. Pressing it again is fine.
 */
export async function watchToday(database: Database, context: AdminActionContext, input: { shown: string | null }, now = new Date()) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  const today = await shopToday(database, shopId, now);
  return database.transaction(async (tx) => {
    // Earlier days are over; nothing needs them.
    await tx.delete(inboxWatch).where(and(eq(inboxWatch.shopId, shopId), lt(inboxWatch.date, today)));
    const before = await todaysWatcher(tx, shopId, today);
    if (before?.userId === me) return before;
    const since = now.toISOString();
    // Each write checks what it replaces, so of two presses at the same time only the first counts.
    const { rowsAffected } = input.shown === null
      ? await tx.insert(inboxWatch).values({ shopId, date: today, userId: me, createdAt: since }).onConflictDoNothing()
      : await tx.update(inboxWatch).set({ userId: me, createdAt: since })
        .where(and(eq(inboxWatch.shopId, shopId), eq(inboxWatch.date, today), eq(inboxWatch.userId, input.shown)));
    if (!rowsAffected) throw changed(await todaysWatcher(tx, shopId, today));
    return todaysWatcher(tx, shopId, today);
  });
}

/** The person stops watching. A colleague who watches is taken over instead, never stopped. */
export async function stopWatching(database: Database, context: AdminActionContext, now = new Date()) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const today = await shopToday(database, shopId, now);
  return database.transaction(async (tx) => {
    const { rowsAffected } = await tx.delete(inboxWatch).where(and(eq(inboxWatch.shopId, shopId), eq(inboxWatch.date, today), eq(inboxWatch.userId, context.actor.id)));
    const after = await todaysWatcher(tx, shopId, today);
    if (!rowsAffected && after) throw changed(after);
    return null;
  });
}
