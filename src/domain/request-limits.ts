import { createHmac, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { requestLimitKeys, requestLimits } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { shopToday } from "./shop-time";

/** At most `max` requests of one `kind` from one visitor in each window. */
export type RequestLimit = { kind: string; max: number; windowMinutes: number };

/**
 * Counts a public request, and refuses it with 429 when the visitor is over the limit (#1194).
 * The network address is never stored: only a hash with the shop's key of the day, so a new day starts from zero.
 * Without an address all such visitors share one count.
 */
export async function limitRequests(database: Database, { kind, max, windowMinutes }: RequestLimit, address: string | null, now = new Date()) {
  const { SHOP_ID } = env();
  const day = await shopToday(database, SHOP_ID, now);
  const windowMs = windowMinutes * 60_000;
  const visitorHash = createHmac("sha256", await keyOf(database, SHOP_ID, day)).update(address ?? "").digest("hex");
  // One statement, so requests at the same moment cannot pass together. At the limit it changes nothing and returns no row.
  const counted = await database.insert(requestLimits)
    .values({ shopId: SHOP_ID, day, kind, visitorHash, windowStart: new Date(Math.floor(now.getTime() / windowMs) * windowMs).toISOString(), count: 1 })
    .onConflictDoUpdate({
      target: [requestLimits.shopId, requestLimits.day, requestLimits.kind, requestLimits.visitorHash, requestLimits.windowStart],
      set: { count: sql`${requestLimits.count} + 1` },
      setWhere: sql`${requestLimits.count} < ${max}`,
    }).returning({ count: requestLimits.count });
  if (counted.length === 0) throw new DomainError("TOO_MANY_REQUESTS", "Too many requests from this connection. Try again in a while.", 429);
}

async function keyOf(database: Database, shopId: string, day: string) {
  const read = () => database.select({ key: requestLimitKeys.key }).from(requestLimitKeys).where(and(eq(requestLimitKeys.shopId, shopId), eq(requestLimitKeys.day, day)));
  const [known] = await read();
  if (known) return known.key;
  await database.insert(requestLimitKeys).values({ shopId, day, key: randomBytes(32).toString("hex") }).onConflictDoNothing();
  // Another request may have made it first.
  return (await read())[0].key;
}
