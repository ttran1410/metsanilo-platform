import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers } from "@/db/schema";
import { DomainError } from "./errors";
import { anonymizeCustomer, clearCustomerRetentionHold, confirmCustomerContact, createCustomer, findRetentionEligibleCustomers, getCustomerProfile, listCustomers, mergeCustomers, renewCustomerContact, setCustomerRetentionHold, updateCustomer } from "./customers";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

function actorName(context: AdminActionContext) { assertAdminActionContext(context); return context.actor.email ?? context.actor.id; }

export type AdminCustomersQuery = Parameters<typeof listCustomers>[1];
export async function getAdminCustomers(database: Database, context: AdminActionContext, query?: AdminCustomersQuery) {
  assertAdminActionContext(context);
  return listCustomers(database, query);
}

/** The profile's review list needs `reviews.read`; its rating and review count stay in the metrics, as in the customer list (#604 C1). */
export async function getAdminCustomerProfile(database: Database, context: AdminActionContext, id: string, options: { canReadReviews: boolean }) {
  assertAdminActionContext(context);
  const profile = await getCustomerProfile(database, id);
  if (!profile || options.canReadReviews) return profile;
  return { ...profile, reviews: undefined };
}

export async function getAdminRetentionEligibleCustomers(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  return findRetentionEligibleCustomers(database);
}

export type AdminCustomerCommand =
  | { action: "update"; id: string; values: AdminCustomerUpdateInput }
  | { action: "notes"; id: string; values: AdminCustomerNotesInput }
  | { action: "merge"; id: string; duplicateId: string; reason: string; confirmProfilePrecedence?: boolean; primaryVersion?: number; duplicateVersion?: number };

export async function executeAdminCustomerCommand(database: Database, context: AdminActionContext, command: AdminCustomerCommand) {
  assertAdminActionContext(context);
  if (command.action === "update") return updateAdminCustomer(database, context, command.id, command.values);
  if (command.action === "notes") return updateAdminCustomerNotes(database, context, command.id, command.values);
  return mergeAdminCustomers(database, context, command.id, command.duplicateId, command.reason, command);
}

export type AdminCustomerCreateInput = Parameters<typeof createCustomer>[1];
export async function createAdminCustomer(database: Database, context: AdminActionContext, input: AdminCustomerCreateInput) { return createCustomer(database, input, actorName(context)); }
export type AdminCustomerUpdateInput = Parameters<typeof updateCustomer>[2];
export async function updateAdminCustomer(database: Database, context: AdminActionContext, id: string, input: AdminCustomerUpdateInput) { return updateCustomer(database, id, input, actorName(context)); }
export async function anonymizeAdminCustomer(database: Database, context: AdminActionContext, id: string) { return anonymizeCustomer(database, id, actorName(context)); }
export async function mergeAdminCustomers(database: Database, context: AdminActionContext, id: string, duplicateId: string, reason: string, options?: Parameters<typeof mergeCustomers>[5]) { return mergeCustomers(database, id, duplicateId, actorName(context), reason, options); }
export type AdminCustomerConfirmationInput = Omit<Parameters<typeof confirmCustomerContact>[3], never>;
export async function confirmAdminCustomerContact(database: Database, context: AdminActionContext, id: string, channel: Parameters<typeof confirmCustomerContact>[3], note?: string) { return confirmCustomerContact(database, id, actorName(context), channel, note); }
export async function renewAdminCustomerContact(database: Database, context: AdminActionContext, id: string) { return renewCustomerContact(database, id, actorName(context)); }
export async function setAdminCustomerRetentionHold(database: Database, context: AdminActionContext, id: string, until: string, reason: string) { return setCustomerRetentionHold(database, id, actorName(context), until, reason); }
export async function clearAdminCustomerRetentionHold(database: Database, context: AdminActionContext, id: string) { return clearCustomerRetentionHold(database, id, actorName(context)); }

export type AdminCustomerNotesInput = {
  expectedVersion?: number;
  notes?: string | null;
};

export async function updateAdminCustomerNotes(
  database: Database,
  context: AdminActionContext,
  id: string,
  input: AdminCustomerNotesInput,
) {
  assertAdminActionContext(context);
  return updateCustomer(database, id, input, actorName(context));
}


export type AdminCustomerIdentityInput = { id: string; action: "KEEP_SEPARATE" | "MERGE"; duplicateId?: string; reason: string; confirmProfilePrecedence?: boolean; primaryVersion?: number; duplicateVersion?: number };
export async function resolveAdminCustomerIdentity(database: Database, context: AdminActionContext, input: AdminCustomerIdentityInput) {
  const actor = actorName(context);
  const reason = input.reason.trim();
  if (!reason) throw new DomainError("VALIDATION_ERROR", "A reason is required to resolve customer identity", 422);
  const now = new Date().toISOString();
  if (input.action === "KEEP_SEPARATE") {
    await database.transaction(async (tx) => {
      const [updated] = await tx.update(customers).set({ matchStatus: "ACTIVE", updatedAt: now }).where(and(eq(customers.id, input.id), eq(customers.shopId, context.shop.id))).returning();
      if (!updated) throw new DomainError("NOT_FOUND", "Customer not found", 404);
      await tx.insert(auditEntries).values({ id: randomUUID(), shopId: context.shop.id, actor, action: "customer.identity_kept_separate", entityType: "customer", entityId: input.id, detailsJson: JSON.stringify({ duplicateId: input.duplicateId ?? null, reason }), createdAt: now });
    });
    return { resolved: true, action: input.action };
  }

  if (!input.duplicateId) throw new DomainError("VALIDATION_ERROR", "Choose the duplicate customer to merge", 422);
  await mergeCustomers(database, input.id, input.duplicateId, actor, reason, { requireMatchingMobile: true, confirmProfilePrecedence: input.confirmProfilePrecedence, primaryVersion: input.primaryVersion, duplicateVersion: input.duplicateVersion });
  return { resolved: true, action: input.action };
}
