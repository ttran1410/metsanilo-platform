import { and, eq, inArray, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customerDistinctPairs, customers } from "@/db/schema";
import { canonicalMobile, stableFacebookId } from "./customer-identity";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { normalizeEmail } from "./order-input";

type Reader = Pick<Database, "select">;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DuplicateReason = "PHONE" | "EMAIL" | "FACEBOOK";

/** The smaller ID first, as `customer_distinct_pairs` stores it. */
export const orderedPair = (one: string, other: string) => one < other ? [one, other] as const : [other, one] as const;

/**
 * Every customer that shares a phone, email or Facebook profile with another one, with the reasons per other customer.
 * Contacts are compared in canonical form, so `040…` and `+358…` match. Pairs that staff decided to keep apart are left out.
 */
export async function findDuplicateCustomers(database: Reader, shopId: string): Promise<Map<string, Map<string, DuplicateReason[]>>> {
  const [rows, pairs] = await Promise.all([
    database.select({ id: customers.id, mobile: customers.mobile, email: customers.email, facebookProfile: customers.facebookProfile }).from(customers).where(eq(customers.shopId, shopId)),
    database.select({ a: customerDistinctPairs.customerAId, b: customerDistinctPairs.customerBId }).from(customerDistinctPairs).where(eq(customerDistinctPairs.shopId, shopId)),
  ]);
  const distinct = new Set(pairs.map(({ a, b }) => `${a}\0${b}`));
  const owners = new Map<string, { reason: DuplicateReason; ids: string[] }>();
  for (const row of rows.filter(isCustomerLinkEligible)) {
    const contacts: Array<[DuplicateReason, string | null | undefined]> = [
      ["PHONE", canonicalMobile(row.mobile) ?? row.mobile?.trim()],
      ["EMAIL", normalizeEmail(row.email)],
      ["FACEBOOK", stableFacebookId(row.facebookProfile) ?? row.facebookProfile?.trim().toLowerCase()],
    ];
    for (const [reason, value] of contacts) {
      if (!value) continue;
      const key = `${reason}\0${value}`;
      const owner = owners.get(key) ?? { reason, ids: [] };
      owner.ids.push(row.id);
      owners.set(key, owner);
    }
  }
  const found = new Map<string, Map<string, DuplicateReason[]>>();
  for (const { reason, ids } of owners.values()) {
    for (const id of ids) for (const other of ids) {
      if (id === other || distinct.has(orderedPair(id, other).join("\0"))) continue;
      const others = found.get(id) ?? new Map<string, DuplicateReason[]>();
      others.set(other, [...(others.get(other) ?? []), reason]);
      found.set(id, others);
    }
  }
  return found;
}

/** Decisions about a customer that was merged or erased no longer say anything about a person. */
export async function forgetDistinctPairs(tx: Transaction, shopId: string, customerIds: string[]) {
  await tx.delete(customerDistinctPairs).where(and(
    eq(customerDistinctPairs.shopId, shopId),
    or(inArray(customerDistinctPairs.customerAId, customerIds), inArray(customerDistinctPairs.customerBId, customerIds)),
  ));
}
