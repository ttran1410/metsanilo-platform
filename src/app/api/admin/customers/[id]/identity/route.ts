import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../module";
import { resolveAdminCustomerIdentity } from "@/domain/admin-customer-actions";
import { DomainError } from "@/domain/errors";

export const runtime = "nodejs";

const identityResolutionSchema = z.object({
  action: z.enum(["KEEP_SEPARATE", "MERGE"]),
  duplicateId: z.string().optional(),
  reason: z.string().trim().min(1),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "customers.identity.resolve",
    parse: async (incoming) => {
      const { id } = await context.params;
      const parsed = identityResolutionSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "A resolution and nonblank reason are required", 422);
      return { id, ...parsed.data };
    },
    run: async (input, { database, context: { actor, shop } }) =>
      resolveAdminCustomerIdentity(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

