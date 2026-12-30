import { randomUUID } from "node:crypto";
import { and, count, desc, eq, exists, inArray, isNull, not, notInArray, or, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, notificationReads, notifications, orders } from "@/db/schema";
import { DomainError } from "./errors";
import { env } from "@/lib/env";
import { matchesText } from "./text-search";
import { parseNotificationFilters, type NotificationFilters, type NotificationSeverity } from "./notification-filters";

export type { NotificationFilters, NotificationSeverity, NotificationStateFilter } from "./notification-filters";

type NotificationDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type RelatedOrderState = "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN" | null;

const HIGH_CATEGORIES = ["NEW_ORDER_OVERDUE", "READY_REVIEW"];
const STANDARD_CATEGORIES = ["NEW_ORDER"];
const NOTIFICATION_READ_INSERT_BATCH_SIZE = 100;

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
  const linkedOrders = canReadOrders && orderIds.length
    ? await database
        .select({ id: orders.id, publicReference: orders.publicReference, customerName: orders.customerName, status: orders.status, productNameEn: orders.productNameEn, productNameFi: orders.productNameFi, volumeMl: orders.volumeMl })
        .from(orders)
        .where(and(eq(orders.shopId, env().SHOP_ID), inArray(orders.id, orderIds)))
    : [];
  const orderById = new Map(linkedOrders.map(({ id, ...order }) => [id, order]));

  return rows.map((row) => {
    const order = orderById.get(row.orderId ?? "") ?? null;
    const relatedOrderState: RelatedOrderState = !row.orderId
      ? null
      : !canReadOrders
        ? "UNKNOWN"
        : order
          ? "AVAILABLE"
          : "UNAVAILABLE";
    return {
      ...row,
      severity: getNotificationSeverity(row.category),
      relatedOrderState,
      /** What the notification is about; null also when the person may not read orders. */
      order,
      deepLink: getNotificationDeepLink(row, relatedOrderState),
    };
  });
}

function notificationConditions(
  database: NotificationDatabase,
  actorId: string,
  filters: NotificationFilters = {},
  options: { canReadOrders?: boolean; excludeUnavailableOrders?: boolean } = {},
) {
  const shopId = env().SHOP_ID;
  const conditions: SQL[] = [eq(notifications.shopId, shopId)];
  const personalRead = database
    .select({ id: notificationReads.id })
    .from(notificationReads)
    .where(and(
      eq(notificationReads.shopId, shopId),
      eq(notificationReads.notificationId, notifications.id),
      eq(notificationReads.userId, actorId),
    ));
  if (options.excludeUnavailableOrders) {
    const linkedOrder = database
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, notifications.orderId), eq(orders.shopId, shopId)));
    conditions.push(or(isNull(notifications.orderId), exists(linkedOrder))!);
  }
  if (filters.state === "UNREAD") conditions.push(not(exists(personalRead)));
  if (filters.state === "READ") conditions.push(exists(personalRead));
  if (filters.category && filters.category !== "ALL") conditions.push(eq(notifications.category, filters.category));
  if (filters.severity === "HIGH") conditions.push(inArray(notifications.category, HIGH_CATEGORIES));
  if (filters.severity === "STANDARD") conditions.push(inArray(notifications.category, STANDARD_CATEGORIES));
  if (filters.severity === "INFO") conditions.push(notInArray(notifications.category, [...HIGH_CATEGORIES, ...STANDARD_CATEGORIES]));
  const query = filters.query?.trim();
  if (query) {
    const aboutOrder = options.canReadOrders
      ? inArray(notifications.orderId, database.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), matchesText(query, [orders.publicReference, orders.customerName], orders.mobile))))
      : undefined;
    conditions.push(or(matchesText(query, [notifications.title, notifications.body]), aboutOrder)!);
  }
  return conditions;
}

export async function countUnreadNotifications(database: Database, actorId: string, canReadOrders: boolean) {
  const [row] = await database
    .select({ count: count() })
    .from(notifications)
    .where(and(...notificationConditions(database, actorId, { state: "UNREAD" }, { canReadOrders, excludeUnavailableOrders: canReadOrders })));
  return Number(row?.count ?? 0);
}

export async function listNotifications(
  database: Database,
  input: NotificationFilters & { page?: number; pageSize?: number } = {},
  options: { actorId: string; canReadOrders?: boolean },
) {
  const filters = parseNotificationFilters(input);
  const requestedPage = Math.max(1, Number.isFinite(input.page) ? Math.floor(input.page!) : 1);
  const pageSize = Math.max(1, Math.min(100, Number.isFinite(input.pageSize) ? Math.floor(input.pageSize!) : 20));
  const canReadOrders = options.canReadOrders ?? false;
  const shouldExcludeUnavailable = canReadOrders && (filters.state === "UNREAD" || filters.state === "READ");
  const conditions = notificationConditions(database, options.actorId, filters, { canReadOrders, excludeUnavailableOrders: shouldExcludeUnavailable });
  const selectPage = (targetPage: number) => database
    .select({ notification: notifications, readAt: notificationReads.readAt })
    .from(notifications)
    .leftJoin(notificationReads, and(
      eq(notificationReads.shopId, env().SHOP_ID),
      eq(notificationReads.notificationId, notifications.id),
      eq(notificationReads.userId, options.actorId),
    ))
    .where(and(...conditions))
    .orderBy(desc(isNull(notificationReads.readAt)), desc(notifications.createdAt))
    .limit(pageSize)
    .offset((targetPage - 1) * pageSize);
  const [initialRows, totalRows, unreadCount, matchingUnreadRows, categoryRows, allRows] = await Promise.all([
    selectPage(requestedPage),
    database.select({ count: count() }).from(notifications).where(and(...conditions)),
    countUnreadNotifications(database, options.actorId, canReadOrders),
    database.select({ count: count() }).from(notifications).where(and(...notificationConditions(database, options.actorId, { ...filters, state: "UNREAD" }, { canReadOrders, excludeUnavailableOrders: canReadOrders }))),
    database.selectDistinct({ category: notifications.category }).from(notifications).where(eq(notifications.shopId, env().SHOP_ID)).orderBy(notifications.category),
    database.select({ count: count() }).from(notifications).where(eq(notifications.shopId, env().SHOP_ID)),
  ]);
  const total = Number(totalRows[0]?.count ?? 0);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, lastPage);
  const rows = page === requestedPage ? initialRows : await selectPage(page);
  return {
    items: await withNotificationLinks(database, rows.map(({ notification, readAt }) => ({ ...notification, readAt: readAt ?? null })), canReadOrders),
    page,
    pageSize,
    total,
    unreadCount,
    /** Every notification of the shop, whatever is searched or filtered. */
    allCount: Number(allRows[0]?.count ?? 0),
    matchingUnreadCount: Number(matchingUnreadRows[0]?.count ?? 0),
    categories: categoryRows.map((row) => row.category),
  };
}

export async function markNotificationReadState(database: Database, id: string, read: boolean, actor: string, actorId: string, canReadOrders = false) {
  const shopId = env().SHOP_ID;
  return database.transaction(async (tx) => {
    const current = await tx.query.notifications.findFirst({
      where: and(eq(notifications.id, id), eq(notifications.shopId, shopId)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Notification not found", 404);
    const [linkedCurrent] = await withNotificationLinks(tx, [current], canReadOrders);
    if (linkedCurrent.relatedOrderState === "UNAVAILABLE") throw new DomainError("NOT_FOUND", "Notification not found", 404);
    const currentRead = await tx.query.notificationReads.findFirst({
      where: and(
        eq(notificationReads.shopId, shopId),
        eq(notificationReads.notificationId, id),
        eq(notificationReads.userId, actorId),
      ),
    });
    const currentReadAt = currentRead?.readAt ?? null;
    if (read ? currentReadAt !== null : currentReadAt === null) {
      return { ...linkedCurrent, readAt: currentReadAt };
    }
    const readAt = read ? new Date().toISOString() : null;
    if (read) {
      const [inserted] = await tx.insert(notificationReads).values({
        id: randomUUID(),
        shopId,
        notificationId: id,
        userId: actorId,
        readAt: readAt!,
      }).onConflictDoNothing().returning();
      if (!inserted) throw new DomainError("CONFLICT", "Notification changed concurrently", 409);
    } else {
      const [deleted] = await tx.delete(notificationReads)
        .where(and(
          eq(notificationReads.shopId, shopId),
          eq(notificationReads.notificationId, id),
          eq(notificationReads.userId, actorId),
          eq(notificationReads.readAt, currentReadAt!),
        ))
        .returning({ id: notificationReads.id });
      if (!deleted) throw new DomainError("CONFLICT", "Notification changed concurrently", 409);
    }
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: read ? "notification.marked_read" : "notification.marked_unread",
      entityType: "notification",
      entityId: id,
      detailsJson: JSON.stringify({ userId: actorId, before: { readAt: currentReadAt }, after: { readAt } }),
      createdAt: new Date().toISOString(),
    });
    return { ...linkedCurrent, readAt };
  });
}

export async function markFilteredNotificationsRead(database: Database, filters: NotificationFilters, actor: string, actorId: string, canReadOrders = false) {
  const shopId = env().SHOP_ID;
  const normalizedFilters = parseNotificationFilters(filters);
  return database.transaction(async (tx) => {
    if (normalizedFilters.state === "READ") return { count: 0 };
    const rows = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(...notificationConditions(tx, actorId, { ...normalizedFilters, state: "UNREAD" }, { canReadOrders, excludeUnavailableOrders: canReadOrders })));
    if (!rows.length) return { count: 0 };
    const ids = rows.map((row) => row.id);
    const readAt = new Date().toISOString();
    const readRows = ids.map((notificationId) => ({
      id: randomUUID(),
      shopId,
      notificationId,
      userId: actorId,
      readAt,
    }));
    let count = 0;
    for (let offset = 0; offset < readRows.length; offset += NOTIFICATION_READ_INSERT_BATCH_SIZE) {
      const inserted = await tx.insert(notificationReads)
        .values(readRows.slice(offset, offset + NOTIFICATION_READ_INSERT_BATCH_SIZE))
        .onConflictDoNothing()
        .returning({ id: notificationReads.id });
      count += inserted.length;
    }
    if (count === 0) return { count: 0 };
    // What was searched can be a customer's name.
    const { query, ...filtersWithoutQuery } = normalizedFilters;
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "notification.filtered_set_marked_read",
      entityType: "notification",
      entityId: "filtered-set",
      detailsJson: JSON.stringify({ count, userId: actorId, filters: filtersWithoutQuery, searched: Boolean(query) }),
      createdAt: readAt,
    });
    return { count };
  });
}
