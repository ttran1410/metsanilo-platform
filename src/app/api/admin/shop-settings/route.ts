import { z } from "zod";
import { shops } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { getAdminSettings, updateAdminSettings } from "@/domain/admin-settings-actions";
import { isRefundWindowDays } from "@/domain/refund-window";
import { executeAdminRoute, parseJson } from "@/app/api/admin/module";
import { incomingCorrelationId } from "@/lib/correlation-id";

export const runtime = "nodejs";

const fields = z.object({
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email().or(z.literal("")).optional(),
  hours: z.string().trim().max(120).optional(),
  nameFi: z.string().trim().min(1).max(100).optional(),
  nameEn: z.string().trim().min(1).max(100).optional(),
  businessName: z.string().trim().max(100).optional(),
  businessId: z.string().trim().max(40).optional(),
  howItWorksVisible: z.boolean().optional(),
  aboutUsVisible: z.boolean().optional(),
  reviewsVisible: z.boolean().optional(),
  active: z.boolean().optional(),
  sameDayCutoffEnabled: z.boolean().optional(),
  sameDayCutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  refundWindowDays: z.number().refine(isRefundWindowDays).optional(),
});
// Last values the client loaded; compared exactly, so they are not trimmed or format-checked.
const expectedFields = z.object({ phone: z.string(), email: z.string(), hours: z.string(), nameFi: z.string(), nameEn: z.string(), businessName: z.string(), businessId: z.string(), howItWorksVisible: z.boolean(), aboutUsVisible: z.boolean(), reviewsVisible: z.boolean(), active: z.boolean(), sameDayCutoffEnabled: z.boolean(), sameDayCutoffTime: z.string(), refundWindowDays: z.number() }).partial();
const command = fields.extend({ expected: expectedFields.optional() });
type SettingsFields = z.infer<typeof fields>;

function toShopColumns(input: SettingsFields) {
  return { contactPhone: input.phone, contactEmail: input.email, contactHours: input.hours, nameFi: input.nameFi, nameEn: input.nameEn, businessName: input.businessName, businessId: input.businessId, howItWorksVisible: input.howItWorksVisible, aboutUsVisible: input.aboutUsVisible, reviewsVisible: input.reviewsVisible, active: input.active, sameDayCutoffEnabled: input.sameDayCutoffEnabled, sameDayCutoffTime: input.sameDayCutoffTime, refundWindowDays: input.refundWindowDays };
}

function response(shop: typeof shops.$inferSelect, updatedBy?: string) {
  return { phone: shop.contactPhone ?? "", email: shop.contactEmail ?? "", hours: shop.contactHours ?? "", nameFi: shop.nameFi ?? "", nameEn: shop.nameEn ?? "", businessName: shop.businessName ?? "", businessId: shop.businessId ?? "", howItWorksVisible: shop.howItWorksVisible ?? true, aboutUsVisible: shop.aboutUsVisible ?? true, reviewsVisible: shop.reviewsVisible ?? true, active: shop.active ?? true, sameDayCutoffEnabled: shop.sameDayCutoffEnabled ?? false, sameDayCutoffTime: shop.sameDayCutoffTime ?? "15:00", refundWindowDays: shop.refundWindowDays ?? 0, ...(updatedBy ? { updatedBy } : {}) };
}

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.read",
    parse: async () => undefined,
    run: async (_input, { database, context }) => response(await getAdminSettings(database, { actor: context.actor, shop: { id: context.shop.shopId } })),
  });
}

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid settings input", 422);
      return parsed.data;
    },
    run: async ({ expected, ...input }, { request: incoming, database, context }) => response(await updateAdminSettings(database, { actor: context.actor, shop: { id: context.shop.shopId } }, toShopColumns(input), { expected: expected && toShopColumns(expected), correlationId: incomingCorrelationId(incoming) })),
  });
}

