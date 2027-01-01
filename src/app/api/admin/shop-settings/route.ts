import { z } from "zod";
import { db } from "@/db/client";
import type { shops } from "@/db/schema";
import { answerHoursColumns, answerHoursOf } from "@/domain/answer-hours";
import { fromZodError } from "@/domain/errors";
import { levelRuleColumns, levelRuleOf } from "@/domain/customer-levels";
import { getAdminSettings, updateAdminSettings } from "@/domain/admin-settings-actions";
import { countryOf, shopCountry } from "@/domain/shop-location";
import { env } from "@/lib/env";
import { executeAdminRoute, parseJson } from "@/app/api/admin/module";
import { incomingCorrelationId } from "@/lib/correlation-id";
import { shopSettingsFields } from "./schema";

export const runtime = "nodejs";

// Last values the client loaded; compared exactly, so they are not trimmed or format-checked.
const expectedFields = z.object({ country: z.string(), usualCity: z.string(), timezone: z.string(), phone: z.string(), email: z.string(), hours: z.string(), nameFi: z.string(), nameEn: z.string(), businessName: z.string(), businessId: z.string(), howItWorksVisible: z.boolean(), aboutUsVisible: z.boolean(), reviewsVisible: z.boolean(), pickersVisible: z.boolean(), waitingListVisible: z.boolean(), orderPageVisible: z.boolean(), visitCountingEnabled: z.boolean(), chatEnabled: z.boolean(), chatStaffEnabled: z.boolean(), chatOrdersEnabled: z.boolean(), chatPromiseFi: z.string(), chatPromiseEn: z.string(), answerHours: z.object({ days: z.array(z.number()), from: z.string(), to: z.string() }), active: z.boolean(), sameDayCutoffEnabled: z.boolean(), sameDayCutoffTime: z.string(), refundWindowDays: z.number(), customerLevels: z.object({ periodMonths: z.number().nullable(), vipMinOrders: z.number(), vipMinVolumeMl: z.number(), regularMinOrders: z.number() }) }).partial();
type SettingsFields = z.infer<ReturnType<typeof shopSettingsFields>>;

function toShopColumns(input: SettingsFields) {
  return { country: input.country, usualCity: input.usualCity, timezone: input.timezone, contactPhone: input.phone, contactEmail: input.email, contactHours: input.hours, nameFi: input.nameFi, nameEn: input.nameEn, businessName: input.businessName, businessId: input.businessId, howItWorksVisible: input.howItWorksVisible, aboutUsVisible: input.aboutUsVisible, reviewsVisible: input.reviewsVisible, pickersVisible: input.pickersVisible, waitingListVisible: input.waitingListVisible, orderPageVisible: input.orderPageVisible, visitCountingEnabled: input.visitCountingEnabled, chatEnabled: input.chatEnabled, chatStaffEnabled: input.chatStaffEnabled, chatOrdersEnabled: input.chatOrdersEnabled, chatPromiseFi: input.chatPromiseFi, chatPromiseEn: input.chatPromiseEn, active: input.active, sameDayCutoffEnabled: input.sameDayCutoffEnabled, sameDayCutoffTime: input.sameDayCutoffTime, refundWindowDays: input.refundWindowDays, ...(input.customerLevels && levelRuleColumns(input.customerLevels)), ...(input.answerHours && answerHoursColumns(input.answerHours)) };
}

function response(shop: typeof shops.$inferSelect, updatedBy?: string) {
  return { country: countryOf(shop), usualCity: shop.usualCity, timezone: shop.timezone, phone: shop.contactPhone ?? "", email: shop.contactEmail ?? "", hours: shop.contactHours ?? "", nameFi: shop.nameFi ?? "", nameEn: shop.nameEn ?? "", businessName: shop.businessName ?? "", businessId: shop.businessId ?? "", howItWorksVisible: shop.howItWorksVisible ?? true, aboutUsVisible: shop.aboutUsVisible ?? true, reviewsVisible: shop.reviewsVisible ?? true, pickersVisible: shop.pickersVisible === true, waitingListVisible: shop.waitingListVisible === true, orderPageVisible: shop.orderPageVisible === true, visitCountingEnabled: shop.visitCountingEnabled, chatEnabled: shop.chatEnabled, chatStaffEnabled: shop.chatStaffEnabled, chatOrdersEnabled: shop.chatOrdersEnabled, chatPromiseFi: shop.chatPromiseFi, chatPromiseEn: shop.chatPromiseEn, answerHours: answerHoursOf(shop), active: shop.active ?? true, sameDayCutoffEnabled: shop.sameDayCutoffEnabled ?? false, sameDayCutoffTime: shop.sameDayCutoffTime ?? "15:00", refundWindowDays: shop.refundWindowDays ?? 0, customerLevels: levelRuleOf(shop), ...(updatedBy ? { updatedBy } : {}) };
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
      const fields = shopSettingsFields(await shopCountry(db(), env().SHOP_ID));
      const parsed = fields.extend({ expected: expectedFields.optional() }).safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid settings input");
      return parsed.data;
    },
    run: async ({ expected, ...input }, { request: incoming, database, context }) => response(await updateAdminSettings(database, { actor: context.actor, shop: { id: context.shop.shopId } }, toShopColumns(input), { expected: expected && toShopColumns(expected), correlationId: incomingCorrelationId(incoming) })),
  });
}

