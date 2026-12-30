import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { shops } from "@/db/schema";
import { todayInTimezone } from "@/lib/format";
import { DomainError } from "./errors";

/** The one source of the shop's time zone (#1157). Every date and time follows it. */
export async function shopTimezone(database: Pick<Database, "select">, shopId: string) {
  const [shop] = await database.select({ timezone: shops.timezone }).from(shops).where(eq(shops.id, shopId));
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  return shop.timezone;
}

export async function shopToday(database: Pick<Database, "select">, shopId: string, now = new Date()) {
  return todayInTimezone(await shopTimezone(database, shopId), now);
}
