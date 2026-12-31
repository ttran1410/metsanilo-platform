import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../module";
import { resolveAdminCustomerIdentity } from "@/domain/admin-customer-actions";
import { fromZodError } from "@/domain/errors";

export const runtime = "nodejs";

const customerIdSchema = z.string().trim().min(1).max(128);
const identityReasonSchema = z.string().trim().min(1).max(500);
const identityRouteParamsSchema = z.strictObject({ id: customerIdSchema });
const identityResolutionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("KEEP_SEPARATE"),
    duplicateId: customerIdSchema,
    reason: identityReasonSchema,
  }),
  z.strictObject({
    action: z.literal("MERGE"),
    duplicateId: customerIdSchema,
    keepOtherName: z.boolean().optional(),
    confirmProfilePrecedence: z.boolean().optional(),
    primaryVersion: z.number().int().positive().optional(),
    duplicateVersion: z.number().int().positive().optional(),
    reason: identityReasonSchema,
  }),
]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "customers.identity.resolve",
    parse: async (incoming) => {
      const params = identityRouteParamsSchema.safeParse(await context.params);
      if (!params.success) throw fromZodError(params.error, "Invalid customer identity resolution command");
      const parsed = identityResolutionSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid customer identity resolution command");
      return { id: params.data.id, ...parsed.data };
    },
    run: async (input, { database, context: { actor, shop } }) =>
      resolveAdminCustomerIdentity(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

