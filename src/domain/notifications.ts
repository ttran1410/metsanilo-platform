import { randomUUID } from "node:crypto";
import { and, count, desc, eq, exists, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, notifications, orders } from "@/db/schema";
import { DomainError } from "./errors";
import { env } from "@/lib/env";
import { parseNotificationFilters, type NotificationFilters, type NotificationSeverity } from "./notification-filters";

export type { NotificationFilters, NotificationSeverity, NotificationStateFilter } from "./notification-filters";

type NotificationDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type RelatedOrderState = "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN" | null;

const HIGH_CATEGORIES = ["NEW_ORDER_OVERDUE", "READY_REVIEW"];
const STANDARD_CATEGORIES = ["NEW_ORDER"];

export function getNotificationSeverity(category: string): NotificationSeverity {
  if (HIGH_CATEGORIES.includes(category)) return "HIGH";
  if (STANDARD_CATEGORIES.includes(category)) return "STANDARD";
  return "INFO";
}

export function getNotificationDeepLink(
  notification: { category: string; orderId: string | null },
  relatedOrderState: RelatedOrderState = "UNKNOWN",
) {
  if (notification.orderId) return relatedOrderState === "AVAILABLE" ? `/admin/orders/${notification.orderId}` : null;
  if (notification.category.includes("AVAILABILITY") || notification.category.includes("CAPACITY")) return "/admin/availability";
  if (notification.category.includes("REVIEW")) return "/admin/reviews";
  return null;
}

async function withNotificationLinks<T extends { category: string; orderId: string | null }>(
  database: NotificationDatabase,
  rows: T[],
  canReadOrders: boolean,
) {
  const orderIds = [...new Set(rows.map((row) => row.orderId).filter((id): id is string => Boolean(id)))];
  const existingOrderIds = canReadOrders && orderIds.length
    ? new Set((await database
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.shopId, env().SHOP_ID), inArray(orders.id, orderIds)))).map((row) => row.id))
    : new Set<string>();

  return rows.map((row) => {
    const relatedOrderState: RelatedOrderState = !row.orderId
      ? null
      : !canReadOrders
        ? "UNKNOWN"
        : existingOrderIds.has(row.orderId)
          ? "AVAILABLE"
          : "UNAVAILABLE";
    return {
      ...row,
      severity: getNotificationSeverity(row.category),
      relatedOrderState,
      deepLink: getNotificationDeepLink(row, relatedOrderState),
    };
  });
}

function notificationConditions(
  database: NotificationDatabase,
  filters: NotificationFilters = {},
  options: { excludeUnavailableOrders?: boolean } = {},
) {
  const shopId = env().SHOP_ID;
  const conditions: SQL[] = [eq(notifications.shopId, shopId)];
  if (options.excludeUnavailableOrders) {
    const linkedOrder = database
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, notifications.orderId), eq(orders.shopId, shopId)));
    conditions.push(or(isNull(notifications.orderId), exists(linkedOrder))!);
  }
  if (filters.state === "UNREAD") conditions.push(isNull(notifications.readAt));
  if (filters.state === "READ") conditions.push(isNotNull(notifications.readAt));
  if (filters.category && filters.category !== "ALL") conditions.push(eq(notifications.category, filters.category));
  if (filters.severity === "HIGH") conditions.push(inArray(notifications.category, HIGH_CATEGORIES));
  if (filters.severity === "STANDARD") conditions.push(inArray(notifications.category, STANDARD_CATEGORIES));
  if (filters.severity === "INFO") conditions.push(notInArray(notifications.category, [...HIGH_CATEGORIES, ...STANDARD_CATEGORIES]));
  const query = filters.query?.trim();
  if (query) {
    const escaped = query.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
    const pattern = `%${escaped}%`;
    conditions.push(sql`(${notifications.title} LIKE ${pattern} ESCAPE '\\' OR ${notifications.body} LIKE ${pattern} ESCAPE '\\')`);
  }
  return conditions;
}

export async function countUnreadNotifications(database: Database, canReadOrders: boolean) {
  const [row] = await database
    .select({ count: count() })
    .from(notifications)
    .where(and(...notificationConditions(database, { state: "UNREAD" }, { excludeUnavailableOrders: canReadOrders })));
  return Number(row?.count ?? 0);
}

export async function listNotifications(
  database: Database,
  input: NotificationFilters & { page?: number; pageSize?: number } = {},
  options: { canReadOrders?: boolean } = {},
) {
  const filters = parseNotificationFilters(input);
  const requestedPage = Math.max(1, Number.isFinite(input.page) ? Math.floor(input.page!) : 1);
  const pageSize = Math.max(1, Math.min(50, Number.isFinite(input.pageSize) ? Math.floor(input.pageSize!) : 20));
  const canReadOrders = options.canReadOrders ?? false;
  const shouldExcludeUnavailable = canReadOrders && (filters.state === "UNREAD" || filters.state === "READ");
  const conditions = notificationConditions(database, filters, { excludeUnavailableOrders: shouldExcludeUnavailable });
  const selectPage = (targetPage: number) => database
    .select()
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(isNull(notifications.readAt)), desc(notifications.createdAt))
    .limit(pageSize)
    .offset((targetPage - 1) * pageSize);
  const [initialRows, totalRows, unreadCount, matchingUnreadRows, categoryRows] = await Promise.all([
    selectPage(requestedPage),
    database.select({ count: count() }).from(notifications).where(and(...conditions)),
    countUnreadNotifications(database, canReadOrders),
    database.select({ count: count() }).from(notifications).where(and(...notificationConditions(database, { ...filters, state: "UNREAD" }, { excludeUnavailableOrders: canReadOrders }))),
    database.selectDistinct({ category: notifications.category }).from(notifications).where(eq(notifications.shopId, env().SHOP_ID)).orderBy(notifications.category),
  ]);
  const total = Number(totalRows[0]?.count ?? 0);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, lastPage);
  const rows = page === requestedPage ? initialRows : await selectPage(page);
  return {
    items: await withNotificationLinks(database, rows, options.canReadOrders ?? false),
    page,
    pageSize,
    total,
    unreadCount,
    matchingUnreadCount: Number(matchingUnreadRows[0]?.count ?? 0),
    categories: categoryRows.map((row) => row.category),
  };
}

export async function markNotificationReadState(database: Database, id: string, read: boolean, actor: string, canReadOrders = false) {
  const shopId = env().SHOP_ID;
  return database.transaction(async (tx) => {
    const current = await tx.query.notifications.findFirst({
      where: and(eq(notifications.id, id), eq(notifications.shopId, shopId)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Notification not found", 404);
    const currentReadAt = current.readAt;
    if (read ? currentReadAt !== null : currentReadAt === null) {
      const [notification] = await withNotificationLinks(tx, [current], canReadOrders);
      return notification;
    }
    const readAt = read ? new Date().toISOString() : null;
    const stateCondition: SQL = read ? isNull(notifications.readAt) : eq(notifications.readAt, currentReadAt!);
    const [updated] = await tx
      .update(notifications)
      .set({ readAt })
      .where(and(eq(notifications.id, id), eq(notifications.shopId, shopId), stateCondition))
      .returning();
    if (!updated) throw new DomainError("CONFLICT", "Notification changed concurrently", 409);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: read ? "notification.marked_read" : "notification.marked_unread",
      entityType: "notification",
      entityId: id,
      detailsJson: JSON.stringify({ before: { readAt: currentReadAt }, after: { readAt } }),
      createdAt: new Date().toISOString(),
    });
    const [notification] = await withNotificationLinks(tx, [updated], canReadOrders);
    return notification;
  });
}

export async function markFilteredNotificationsRead(database: Database, filters: NotificationFilters, actor: string, canReadOrders = false) {
  const shopId = env().SHOP_ID;
  const normalizedFilters = parseNotificationFilters(filters);
  return database.transaction(async (tx) => {
    const rows = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(...notificationConditions(tx, normalizedFilters, { excludeUnavailableOrders: canReadOrders }), isNull(notifications.readAt)));
    if (!rows.length) return { count: 0 };
    const ids = rows.map((row) => row.id);
    const readAt = new Date().toISOString();
    const result = await tx
      .update(notifications)
      .set({ readAt })
      .where(and(eq(notifications.shopId, shopId), inArray(notifications.id, ids), isNull(notifications.readAt)))
      .run();
    const count = Number(result.rowsAffected);
    if (count === 0) return { count: 0 };
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "notification.filtered_set_marked_read",
      entityType: "notification",
      entityId: "filtered-set",
      detailsJson: JSON.stringify({ count, filters: normalizedFilters }),
      createdAt: readAt,
    });
    return { count };
  });
}
