import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customerDistinctPairs, customers } from "@/db/schema";
import { hasUserPermission } from "./access";
import { orderedPair } from "./customer-duplicates";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { assertLevelRule, type CustomerLevelRule } from "./customer-levels";
import { DomainError } from "./errors";
import { anonymizeCustomer, clearCustomerRetentionHold, confirmCustomerContact, countCustomerLevels, createCustomer, getCustomerProfile, listCustomers, mergeCustomers, renewCustomerContact, setCustomerRetentionHold, updateCustomer } from "./customers";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { linkAccess } from "./admin-order-actions";
import { placesOfCustomer } from "./customer-records";
import { conversationsOfCustomer } from "./inbox/conversation-orders";
import { countErasableConversations } from "./inbox/retention";
import { countOrderLinksOf, customerLinks } from "./order-links";
import { withoutFields } from "./without-fields";

function actorId(context: AdminActionContext) { assertAdminActionContext(context); return context.actor.id; }

/** Stored, but no screen reads them (#963). */
const UNSHOWN_FIELDS = ["matchStatus", "contactConfirmedBy"] as const;

export type AdminCustomersQuery = Parameters<typeof listCustomers>[1];
/** `withDataEnds` is for people who may keep customer data longer (#1225). */
export async function getAdminCustomers(database: Database, context: AdminActionContext, query?: AdminCustomersQuery) {
  assertAdminActionContext(context);
  const list = await listCustomers(database, query);
  return { ...list, items: list.items.map((customer) => withoutFields(customer, UNSHOWN_FIELDS)) };
}

export async function getAdminCustomerLevelCounts(database: Database, context: AdminActionContext, rule: CustomerLevelRule) {
  assertAdminActionContext(context);
  assertLevelRule(rule);
  return countCustomerLevels(database, rule);
}

/** The profile's review list needs `reviews.read`; its rating and review count stay in the metrics, as in the customer list (#604 C1). When the data ends is for people who may keep it longer (#1224). */
export async function getAdminCustomerProfile(database: Database, context: AdminActionContext, id: string, options: { canReadReviews: boolean; canManageRetention: boolean; canReadOrders: boolean; /** Both fail closed. */ canReadInbox?: boolean; canErase?: boolean }) {
  assertAdminActionContext(context);
  const profile = await getCustomerProfile(database, id);
  if (!profile) return null;
  // The private link of each order is for people who may open the order itself (#1217).
  const links = options.canReadOrders ? await customerLinks(database, profile.orders.map(({ id: orderId }) => orderId), await linkAccess(database, context)) : null;
  return { ...profile, orders: profile.orders.map((order) => ({ ...order, customerLink: links?.get(order.id) })), customer: withoutFields(profile.customer, UNSHOWN_FIELDS), reviews: options.canReadReviews ? profile.reviews : undefined, dataEnd: options.canManageRetention ? profile.dataEnd : undefined, conversations: options.canReadInbox ? await conversationsOfCustomer(database, context.shop.id, id) : undefined, erasablePlaces: options.canErase && !profile.anonymized ? await erasablePlaces(database, context.shop.id, id) : undefined, erasableConversationCount: options.canErase && !profile.anonymized ? await countErasableConversations(database, context.shop.id, id) : undefined, erasableOrderLinkCount: options.canErase && !profile.anonymized ? await countOrderLinksOf(database, context.shop.id, id) : undefined };
}

/** The places in line that an erase deletes, for its dialog (#1207). */
async function erasablePlaces(database: Database, shopId: string, customerId: string) {
  const { own, otherNumber } = await placesOfCustomer(database, shopId, customerId);
  return { all: own.length + otherNumber.length, otherNumber: otherNumber.length };
}

/** What a change answers: the profile only with `customers.read`, else no more than the next change needs (#1050). */
export async function visibleChangedCustomer(database: Database, context: AdminActionContext, customer: typeof customers.$inferSelect) {
  assertAdminActionContext(context);
  if (await hasUserPermission(database, context.actor, "customers.read")) return withoutFields(customer, UNSHOWN_FIELDS);
  return { id: customer.id, version: customer.version, consentVersion: customer.consentVersion };
}

export type AdminCustomerCommand =
  | { action: "update"; id: string; values: AdminCustomerUpdateInput }
  | { action: "notes"; id: string; values: AdminCustomerNotesInput }
  | { action: "merge"; id: string; duplicateId: string; reason: string; keepOtherName?: boolean; confirmProfilePrecedence?: boolean; primaryVersion?: number; primaryUpdatedAt?: string; duplicateVersion?: number; duplicateUpdatedAt?: string };

export async function executeAdminCustomerCommand(database: Database, context: AdminActionContext, command: AdminCustomerCommand) {
  assertAdminActionContext(context);
  if (command.action === "update") return updateAdminCustomer(database, context, command.id, command.values);
  if (command.action === "notes") return updateAdminCustomerNotes(database, context, command.id, command.values);
  return mergeAdminCustomers(database, context, command.id, command.duplicateId, command.reason, command);
}

export type AdminCustomerCreateInput = Parameters<typeof createCustomer>[1];
export async function createAdminCustomer(database: Database, context: AdminActionContext, input: AdminCustomerCreateInput) { return createCustomer(database, input, actorId(context)); }
export type AdminCustomerUpdateInput = Parameters<typeof updateCustomer>[2];
export async function updateAdminCustomer(database: Database, context: AdminActionContext, id: string, input: AdminCustomerUpdateInput) { return updateCustomer(database, id, input, actorId(context)); }
export async function anonymizeAdminCustomer(database: Database, context: AdminActionContext, id: string) { return anonymizeCustomer(database, id, actorId(context)); }
export async function mergeAdminCustomers(database: Database, context: AdminActionContext, id: string, duplicateId: string, reason: string, options?: Parameters<typeof mergeCustomers>[5]) { return mergeCustomers(database, id, duplicateId, actorId(context), reason, options); }
export type AdminCustomerConfirmationInput = Omit<Parameters<typeof confirmCustomerContact>[3], never>;
export async function confirmAdminCustomerContact(database: Database, context: AdminActionContext, id: string, channel: Parameters<typeof confirmCustomerContact>[3], note?: string) { return confirmCustomerContact(database, id, actorId(context), channel, note); }
export async function renewAdminCustomerContact(database: Database, context: AdminActionContext, id: string) { return renewCustomerContact(database, id, actorId(context)); }
export async function setAdminCustomerRetentionHold(database: Database, context: AdminActionContext, id: string, until: string, reason: string) { return setCustomerRetentionHold(database, id, actorId(context), until, reason); }
export async function clearAdminCustomerRetentionHold(database: Database, context: AdminActionContext, id: string) { return clearCustomerRetentionHold(database, id, actorId(context)); }

export type AdminCustomerNotesInput = {
  expectedVersion?: number;
  expectedUpdatedAt?: string;
  notes?: string | null;
};

export async function updateAdminCustomerNotes(
  database: Database,
  context: AdminActionContext,
  id: string,
  input: AdminCustomerNotesInput,
) {
  assertAdminActionContext(context);
  return updateCustomer(database, id, input, actorId(context));
}


export type AdminCustomerIdentityInput = { id: string; action: "KEEP_SEPARATE" | "MERGE"; duplicateId?: string; reason: string; keepOtherName?: boolean; confirmProfilePrecedence?: boolean; primaryVersion?: number; duplicateVersion?: number };
export async function resolveAdminCustomerIdentity(database: Database, context: AdminActionContext, input: AdminCustomerIdentityInput) {
  const actor = actorId(context);
  const reason = input.reason.trim();
  if (!reason) throw new DomainError("VALIDATION_ERROR", "A reason is required to resolve customer identity", 422);
  const { duplicateId } = input;
  if (!duplicateId) throw new DomainError("VALIDATION_ERROR", "Choose the other customer", 422, { duplicateId: "REQUIRED" });
  const now = new Date().toISOString();
  if (input.action === "KEEP_SEPARATE") {
    if (duplicateId === input.id) throw new DomainError("VALIDATION_ERROR", "Choose two different customers", 422, { duplicateId: "SAME_CUSTOMER" });
    const [customerAId, customerBId] = orderedPair(input.id, duplicateId);
    await database.transaction(async (tx) => {
      const both = await tx.select({ id: customers.id, mobile: customers.mobile }).from(customers).where(and(inArray(customers.id, [input.id, duplicateId]), eq(customers.shopId, context.shop.id)));
      if (both.filter(isCustomerLinkEligible).length !== 2) throw new DomainError("NOT_FOUND", "Customer not found", 404);
      const saved = await tx.insert(customerDistinctPairs).values({ shopId: context.shop.id, customerAId, customerBId, reason, decidedBy: actor, decidedAt: now }).onConflictDoNothing().run();
      // Somebody else decided the same already.
      if (saved.rowsAffected === 0) return;
      await tx.update(customers).set({ matchStatus: "ACTIVE" }).where(and(eq(customers.id, input.id), eq(customers.shopId, context.shop.id)));
      await tx.insert(auditEntries).values({ id: randomUUID(), shopId: context.shop.id, actor, action: "customer.identity_kept_separate", entityType: "customer", entityId: input.id, detailsJson: JSON.stringify({ duplicateId, reason }), createdAt: now });
    });
    return { resolved: true, action: input.action };
  }

  await mergeCustomers(database, input.id, duplicateId, actor, reason, { requireMatchingMobile: true, keepOtherName: input.keepOtherName, confirmProfilePrecedence: input.confirmProfilePrecedence, primaryVersion: input.primaryVersion, duplicateVersion: input.duplicateVersion });
  return { resolved: true, action: input.action };
}
