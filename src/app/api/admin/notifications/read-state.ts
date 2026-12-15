import { z } from "zod";
import { hasUserPermission } from "@/domain/access";
import { markAdminNotificationReadState } from "@/domain/admin-notification-actions";
import { DomainError } from "@/domain/errors";
import { executeAdminRoute } from "../module";

export function updateNotificationReadState(request: Request, params: Promise<{ id: string }>, read: boolean) {
  return executeAdminRoute(request, {
    permission: "notifications.read",
    parse: async () => {
      const parsed = z.object({ id: z.string().min(1) }).safeParse(await params);
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid notification ID", 422);
      return parsed.data.id;
    },
    run: async (id, { database, context: { actor, shop } }) => {
      const canReadOrders = await hasUserPermission(database, actor, "orders.read");
      return markAdminNotificationReadState(database, { actor, shop: { id: shop.shopId } }, id, read, canReadOrders);
    },
  });
}
