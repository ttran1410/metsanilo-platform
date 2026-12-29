import { z } from "zod";
import { hasUserPermission } from "@/domain/access";
import { fromZodError } from "@/domain/errors";
import { notificationFiltersSchema, parseNotificationFilters, type NotificationFilters } from "@/domain/notification-filters";
import { getAdminNotifications, markAdminFilteredNotificationsRead, markAdminNotificationReadState } from "@/domain/admin-notification-actions";
import { executeAdminRoute, parseJson } from "../module";

export const runtime = "nodejs";

const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), id: z.string().min(1) }),
  z.object({ action: z.literal("unread"), id: z.string().min(1) }),
  z.object({
    action: z.literal("mark-filtered-read"),
    filters: notificationFiltersSchema,
  }),
]);

function filtersFromUrl(url: URL): NotificationFilters & { state: NonNullable<NotificationFilters["state"]> } {
  const filters = parseNotificationFilters({
    state: url.searchParams.get("state") ?? undefined,
    category: url.searchParams.get("category") ?? undefined,
    severity: url.searchParams.get("severity") ?? undefined,
    query: url.searchParams.get("q") ?? undefined,
  });
  return { ...filters, state: filters.state ?? "UNREAD" };
}

/** Without it, 20: the size before the screen could choose. */
const pageSizeSchema = z.enum(["25", "50", "100"]).transform(Number).optional();

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "notifications.read",
    parse: async (incoming) => {
      const url = new URL(incoming.url);
      const view = url.searchParams.get("view");
      const pageSize = pageSizeSchema.safeParse(url.searchParams.get("pageSize") ?? undefined);
      if (!pageSize.success) throw fromZodError(pageSize.error, "Invalid notification page size");
      return {
        ...filtersFromUrl(url),
        page: Number(url.searchParams.get("page") || 1),
        pageSize: view === "recent" ? 6 : pageSize.data ?? 20,
        recent: view === "recent",
      };
    },
    run: async (input, { database, context }) => {
      const canReadOrders = await hasUserPermission(database, context.actor, "orders.read");
      return getAdminNotifications(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input, canReadOrders);
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "notifications.read",
    parse: async (incoming) => {
      const parsed = mutation.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid notification action");
      return parsed.data;
    },
    run: async (input, { database, context: { actor, shop } }) => {
      const canReadOrders = await hasUserPermission(database, actor, "orders.read");
      if (input.action === "read" || input.action === "unread") {
        return markAdminNotificationReadState(database, { actor, shop: { id: shop.shopId } }, input.id, input.action === "read", canReadOrders);
      }
      return markAdminFilteredNotificationsRead(database, { actor, shop: { id: shop.shopId } }, input.filters, canReadOrders);
    },
  });
}
