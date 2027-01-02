import { customerProfileSchema } from "../profile-schema";
import { z } from "zod";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";
import { getAdminCustomerProfile } from "@/domain/admin-customer-actions";
import { anonymizeAdminCustomer, executeAdminCustomerCommand, visibleChangedCustomer } from "@/domain/admin-customer-actions";
import { MAX_SECOND_NAMES } from "@/domain/customer-search";
import { DomainError } from "@/domain/errors";
import { hasUserPermission } from "@/domain/access";

export const runtime = "nodejs";

const updateSchema = customerProfileSchema.extend({
  action: z.enum(["update", "notes", "merge"]).optional().default("update"),
  name: z.string().min(2).max(120).optional(),
  secondNames: z.array(z.string().trim().min(2).max(120)).max(MAX_SECOND_NAMES).optional(),
  mobile: z.string().max(40).optional().nullable().or(z.literal("")),
  email: z
    .preprocess(
      (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
      z.string().email().optional().nullable().or(z.literal(""))
    )
    .optional(),
  facebookProfile: z.string().max(255).optional().nullable().or(z.literal("")),
  notes: z.string().max(2000).optional().nullable(),
  expectedVersion: z.number().int().positive().optional(),
  // The `updatedAt` loaded with that version, here and for the two profiles of a merge: a conflict then names the person and the fields.
  expectedUpdatedAt: z.string().optional(),
  expectedConsentVersion: z.number().int().positive().optional(),
  marketingConsent: z.boolean().optional(),
  keepOtherName: z.boolean().optional(),
  confirmProfilePrecedence: z.boolean().optional(),
  primaryVersion: z.number().int().positive().optional(),
  primaryUpdatedAt: z.string().optional(),
  duplicateVersion: z.number().int().positive().optional(),
  duplicateUpdatedAt: z.string().optional(),
  duplicateId: z.string().optional(),
  reason: z.string().trim().optional(),
});

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "customers.read",
    parse: async () => (await context.params).id,
    run: async (customerId, { database, context: { actor, shop } }) => {
      const [canReadReviews, canManageRetention, canReadOrders, canReadInbox, canErase] = await Promise.all([hasUserPermission(database, actor, "reviews.read"), hasUserPermission(database, actor, "customers.retention.manage"), hasUserPermission(database, actor, "orders.read"), hasUserPermission(database, actor, "inbox.read"), hasUserPermission(database, actor, "customers.anonymize")]);
      const profile = await getAdminCustomerProfile(database, { actor, shop: { id: shop.shopId } }, customerId, { canReadReviews, canManageRetention, canReadOrders, canReadInbox, canErase });
      if (!profile) throw new DomainError("NOT_FOUND", "Customer not found", 404);
      return profile;
    },
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permissions: ["customers.write", "customers.identity.resolve"],
    parse: async (incoming) => {
      const { id } = await context.params;
      const parsed = updateSchema.superRefine((input, validation) => {
        if (input.action !== "merge" && input.expectedVersion === undefined) {
          validation.addIssue({ code: "custom", path: ["expectedVersion"], message: "A customer profile version is required" });
        }
        if (input.action === "merge" && input.duplicateId === id) {
          validation.addIssue({ code: "custom", path: ["duplicateId"], message: "A customer cannot be merged into itself" });
        }
        if (input.action === "merge" && !input.reason) {
          validation.addIssue({ code: "custom", path: ["reason"], message: "A reason is required to merge customers" });
        }
      }).safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid customer payload", 422);
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      await assertAdminPermission(context, input.action === "merge" ? "customers.identity.resolve" : "customers.write");
      if (input.action === "update" && input.marketingConsent !== undefined) {
        await assertAdminPermission(context, "customers.consent.write");
      }
    },
    run: async (input, { database, context: execContext }) => {
      const { id } = await context.params;
      const actionContext = { actor: execContext.actor, shop: { id: execContext.shop.shopId } };

      const answer = async (changed: ReturnType<typeof executeAdminCustomerCommand>) => visibleChangedCustomer(database, actionContext, await changed);

      if (input.action === "merge") {
        if (!input.duplicateId) {
          throw new DomainError("VALIDATION_ERROR", "duplicateId is required to merge customers", 422);
        }
        return answer(executeAdminCustomerCommand(database, actionContext, { action: "merge", id, duplicateId: input.duplicateId, reason: input.reason!, keepOtherName: input.keepOtherName, confirmProfilePrecedence: input.confirmProfilePrecedence, primaryVersion: input.primaryVersion, primaryUpdatedAt: input.primaryUpdatedAt, duplicateVersion: input.duplicateVersion, duplicateUpdatedAt: input.duplicateUpdatedAt }));
      }

      if (input.action === "notes") {
        return answer(executeAdminCustomerCommand(database, actionContext, { action: "notes", id, values: { notes: input.notes, expectedVersion: input.expectedVersion, expectedUpdatedAt: input.expectedUpdatedAt } }));
      }

      try {
        return await answer(executeAdminCustomerCommand(database, actionContext, { action: "update", id, values: input }));
      } catch (error) {
        // Which profile holds the contact is for people who may read it.
        if (error instanceof DomainError && error.code === "CUSTOMER_IDENTITY_AMBIGUOUS" && !(await hasUserPermission(database, execContext.actor, "customers.read"))) {
          throw new DomainError(error.code, error.message, error.status);
        }
        throw error;
      }
    },
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "customers.anonymize",
    parse: async () => (await context.params).id,
    run: async (customerId, { database, context: { actor, shop } }) =>
      anonymizeAdminCustomer(database, { actor, shop: { id: shop.shopId } }, customerId),
  });
}

