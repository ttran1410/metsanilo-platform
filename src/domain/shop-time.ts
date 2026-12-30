import type { Database } from "@/db/client";
import { todayInTimezone } from "@/lib/format";
import { shopLocation } from "./shop-location";

/** The shop's time zone, which every date and time follows (#1157). */
export const shopTimezone = async (database: Pick<Database, "select">, shopId: string) => (await shopLocation(database, shopId)).timezone;

export async function shopToday(database: Pick<Database, "select">, shopId: string, now = new Date()) {
  return todayInTimezone(await shopTimezone(database, shopId), now);
}
