import { hasUserPermission } from "@/domain/access";
import { customerProfileSchema } from "./profile-schema";
import { z } from "zod";
import { createAdminCustomer, getAdminCustomers, visibleChangedCustomer } from "@/domain/admin-customer-actions";
import { CUSTOMER_SEARCH_FIELDS } from "@/domain/customer-search";
import { DomainError, fromZodError } from "@/domain/errors";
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

const listSchema = z.object({
  q: z.string().optional(),
  field: z.enum(CUSTOMER_SEARCH_FIELDS).optional(),
  view: z.enum(["all", "vip", "regulars", "duplicates", "ending", "consent"]).optional(),
  productId: z.string().min(1).max(128).optional(),
  lastOrderFrom: z.iso.date().optional(),
  lastOrderTo: z.iso.date().optional(),
  sort: z.enum(["recent", "spend_desc", "litres_desc", "name_asc"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(250).optional(),
});

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "customers.read",
    parse: async () => {
      const parsed = listSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid customer list query");
      return parsed.data;
    },
    authorize: async ({ view }, { context }) => {
      if (view === "ending") await assertAdminPermission(context, "customers.retention.manage");
    },
    run: async ({ q, ...query }, { database, context }) => getAdminCustomers(database, { actor: context.actor, shop: { id: context.shop.shopId } }, {
      search: q, ...query, withDataEnds: await hasUserPermission(database, context.actor, "customers.retention.manage"),
    }),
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
      const actionContext = { actor, shop: { id: shop.shopId } };
      try {
        return await visibleChangedCustomer(database, actionContext, await createAdminCustomer(database, actionContext, input));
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
