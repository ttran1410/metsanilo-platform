import { hasUserPermission } from "@/domain/access";
import { customerProfileSchema } from "./profile-schema";
import { z } from "zod";
import { createAdminCustomer, getAdminCustomers } from "@/domain/admin-customer-actions";
import { DomainError } from "@/domain/errors";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../module";

export const runtime = "nodejs";

const createSchema = customerProfileSchema.extend({
  name: z.string().min(2).max(120),
  mobile: z.string().max(40).optional().nullable().or(z.literal("")),
  email: z.string().email().optional().nullable().or(z.literal("")),
  facebookProfile: z.string().max(255).optional().nullable().or(z.literal("")),
  marketingConsent: z.boolean().optional(),
  notes: z.string().max(2000).optional().nullable(),
});

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "customers.read",
    parse: async () => new URL(request.url).searchParams,
    run: async (searchParams, { database, context }) => {
      const q = searchParams.get("q") ?? searchParams.get("search") ?? "";
      const filter = (searchParams.get("filter") ?? "all") as "all" | "vip" | "conflicts" | "consent";
      const sort = (searchParams.get("sort") ?? "recent") as "spend_desc" | "litres_desc" | "recent" | "name_asc";
      const page = Math.max(1, Number(searchParams.get("page") ?? 1));
      const limit = Math.max(1, Math.min(250, Number(searchParams.get("limit") ?? 150)));
      return getAdminCustomers(database, { actor: context.actor, shop: { id: context.shop.shopId } }, {
        search: q,
        filter,
        sort,
        page,
        limit,
      });
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "customers.write",
    parse: async (incoming) => {
      const parsed = createSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid customer inputs", 422);
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      if (input.marketingConsent !== undefined) await assertAdminPermission(context, "customers.consent.write");
    },
    run: async (input, { database, context: { actor, shop } }) => {
      try {
        return await createAdminCustomer(database, { actor, shop: { id: shop.shopId } }, input);
      } catch (error) {
        if (error instanceof DomainError && error.code === "CUSTOMER_ALREADY_EXISTS" &&
          !(await hasUserPermission(database, actor, "customers.read"))) {
          throw new DomainError(error.code, error.message, error.status);
        }
        throw error;
      }
    },

  });
}
