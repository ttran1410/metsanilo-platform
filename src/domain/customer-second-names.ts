import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customerSecondNames } from "@/db/schema";
import { isSameName } from "./customer-search";

/** The other people who order as a customer (#1175). A name is never on one customer twice, and its changes go with a new version of the customer. */

/** The names without empty ones, repeats and the customer's first name. */
export function distinctSecondNames(names: string[], firstName: string) {
  const kept: string[] = [];
  for (const name of names.map((text) => text.trim())) {
    if (name && ![firstName, ...kept].some((other) => isSameName(name, other))) kept.push(name);
  }
  return kept;
}

/** Of everybody in the shop who has any, or of one customer. */
export async function loadSecondNames(database: Pick<Database, "select">, shopId: string, customerId?: string): Promise<Map<string, string[]>> {
  const rows = await database.select({ customerId: customerSecondNames.customerId, name: customerSecondNames.name }).from(customerSecondNames)
    .where(and(eq(customerSecondNames.shopId, shopId), customerId === undefined ? undefined : eq(customerSecondNames.customerId, customerId)))
    .orderBy(asc(customerSecondNames.createdAt), asc(customerSecondNames.name));
  return new Map([...Map.groupBy(rows, (row) => row.customerId)].map(([id, own]) => [id, own.map(({ name }) => name)]));
}

/** Changes `before` to `after`. */
export async function saveSecondNames(tx: Pick<Database, "insert" | "delete">, customer: { shopId: string; id: string }, before: string[], after: string[], now: string) {
  const [gone, added] = [before.filter((name) => !after.includes(name)), after.filter((name) => !before.includes(name))];
  if (gone.length > 0) await tx.delete(customerSecondNames).where(and(eq(customerSecondNames.shopId, customer.shopId), eq(customerSecondNames.customerId, customer.id), inArray(customerSecondNames.name, gone)));
  if (added.length > 0) await tx.insert(customerSecondNames).values(added.map((name) => ({ shopId: customer.shopId, customerId: customer.id, name, createdAt: now })));
}

export const secondNamesOf = async (database: Pick<Database, "select">, shopId: string, customerId: string) => (await loadSecondNames(database, shopId, customerId)).get(customerId) ?? [];

/** Says how many there were. */
export async function forgetSecondNames(tx: Pick<Database, "delete">, shopId: string, customerId: string) {
  return (await tx.delete(customerSecondNames).where(and(eq(customerSecondNames.shopId, shopId), eq(customerSecondNames.customerId, customerId)))).rowsAffected;
}
