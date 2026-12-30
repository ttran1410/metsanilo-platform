import type { Database } from "@/db/client";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { listNotifications, markFilteredNotificationsRead, markNotificationReadState, type NotificationFilters } from "./notifications";

export type AdminNotificationQuery = NotificationFilters & { page?: number; pageSize?: number };

export async function getAdminNotifications(database: Database, context: AdminActionContext, input: AdminNotificationQuery, canReadOrders: boolean) {
  assertAdminActionContext(context);
  return listNotifications(database, input, { actorId: context.actor.id, canReadOrders });
}

export async function markAdminNotificationReadState(database: Database, context: AdminActionContext, id: string, read: boolean, canReadOrders: boolean) { assertAdminActionContext(context); return markNotificationReadState(database, id, read, context.actor.id, context.actor.id, canReadOrders); }
export async function markAdminFilteredNotificationsRead(database: Database, context: AdminActionContext, filters: NotificationFilters, canReadOrders: boolean) { assertAdminActionContext(context); return markFilteredNotificationsRead(database, filters, context.actor.id, context.actor.id, canReadOrders); }
