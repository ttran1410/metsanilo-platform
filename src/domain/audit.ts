import { and, count, desc, eq, gte, inArray, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orders, products, users } from "@/db/schema";
import { normalizeEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { permissionLabel, type Permission } from "@/lib/permissions";
import type { AuditCategory, AuditDateRange, AuditSeverity } from "./audit-query";

export type { AuditCategory, AuditDateRange, AuditSeverity } from "./audit-query";

/** Whose data the reader may see: `customers.read` and `orders.read` (#1051). */
export type AuditAccess = { customers: boolean; orders: boolean };

const DETAIL_PERMISSIONS: Readonly<Record<string, { access: keyof AuditAccess; permission: Permission }>> = {
  customer: { access: "customers", permission: "customers.read" },
  order: { access: "orders", permission: "orders.read" },
};

/** The permission the reader lacks for this entry's details, if any. The entry itself is always shown. */
function missingDetailPermission(entityType: string, access: AuditAccess): Permission | undefined {
  const needed = DETAIL_PERMISSIONS[entityType.toLowerCase()];
  return needed && !access[needed.access] ? needed.permission : undefined;
}

export interface AuditDiff {
  summary: string;
  reason?: string;
  correlationId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changes?: Array<{ field: string; oldVal: unknown; newVal: unknown }>;
  rawPayload?: Record<string, unknown>;
  /** The reader may not see the details; `summary` says which permission they need (#1051). */
  hidden?: true;
}

export interface FormattedAuditItem {
  id: string;
  actor: string;
  actorDisplayName?: string;
  actorEmail?: string;
  actorInfo: { name: string; subtitle?: string; type: "SYSTEM" | "PUBLIC" | "STAFF" };
  action: string;
  actionTitle: string;
  actionIcon: string;
  entityType: string;
  entityId: string;
  targetInfo: { label: string; href?: string };
  detailsJson: string;
  createdAt: string;
  severity: AuditSeverity;
  category: AuditCategory;
  diff: AuditDiff;
  correlationId?: string;
}

export function formatAuditActionTitle(action: string): { title: string; icon: string } {
  const act = action.toLowerCase();
  if (act === "order.payment_recorded" || act.includes("payment")) return { title: "Payment recorded", icon: "CreditCard" };
  if (act === "order.status_transition" || act.includes("status")) return { title: "Status changed", icon: "RefreshCw" };
  if (act === "order.price_adjusted" || act.includes("price")) return { title: "Price adjusted", icon: "Tag" };
  if (act === "order.refund_recorded" || act.includes("refund")) return { title: "Refund processed", icon: "ReceiptRefund" };
  if (act.includes("created")) return { title: "Record created", icon: "PlusCircle" };
  if (act.includes("permission_granted") || act.includes("grant")) return { title: "Permission granted", icon: "KeyRound" };
  if (act.includes("permission_revoked") || act.includes("revoke")) return { title: "Permission revoked", icon: "Lock" };
  if (act.includes("role")) return { title: "Role updated", icon: "UserCheck" };
  if (act.includes("merged")) return { title: "Profiles merged", icon: "GitMerge" };
  if (act.includes("availability")) return { title: "Availability updated", icon: "Calendar" };
  if (act.includes("note")) return { title: "Note added", icon: "FileText" };
  if (act.includes("updated")) return { title: "Record updated", icon: "Pencil" };
  if (act.includes("delete")) return { title: "Record deleted", icon: "Trash2" };
  return { title: action.replaceAll(".", " ").replaceAll("_", " "), icon: "Activity" };
}

export function formatAuditActor(
  actor: string,
  matchedUser?: { displayName: string; email?: string | null; role: string }
) {
  const norm = actor.toLowerCase().trim();
  if (norm === "system" || norm === "webhook" || norm.includes("cron")) {
    return { name: "System / Webhook", type: "SYSTEM" as const };
  }
  if (norm === "public" || norm === "guest" || norm === "customer") {
    return { name: "Online Customer", type: "PUBLIC" as const };
  }
  if (matchedUser) {
    return {
      name: matchedUser.displayName,
      subtitle: matchedUser.email ?? matchedUser.role,
      type: "STAFF" as const,
    };
  }
  if (actor.includes("@")) {
    return { name: actor.split("@")[0], subtitle: actor, type: "STAFF" as const };
  }
  return { name: actor, type: "STAFF" as const };
}

export function resolveAuditTargetLabel(
  entityType: string,
  entityId: string,
  detailsJson: string,
  orderMap?: Map<string, string>,
  customerMap?: Map<string, { name: string; email?: string | null }>,
  productMap?: Map<string, string>,
  userMap?: Map<string, { displayName: string }>
): { label: string; href?: string } {
  const type = entityType.toLowerCase();
  try {
    const details = JSON.parse(detailsJson);
    if (type === "order") {
      const ref = details.publicReference ?? details.orderRef ?? orderMap?.get(entityId);
      if (ref) return { label: `Order #${ref}`, href: `/admin/orders/${entityId}` };
      return { label: `Order #${entityId.slice(0, 8)}`, href: `/admin/orders/${entityId}` };
    }
    if (type === "customer") {
      const cust = customerMap?.get(entityId);
      const name = details.customerName ?? cust?.name;
      if (name) return { label: `Customer: ${name}`, href: `/admin/customers/${entityId}` };
      return { label: `Customer #${entityId.slice(0, 8)}`, href: `/admin/customers/${entityId}` };
    }
    if (type === "product") {
      const prodName = details.productName ?? productMap?.get(entityId);
      if (prodName) return { label: `Product: ${prodName}`, href: `/admin/products` };
      return { label: `Product #${entityId.slice(0, 8)}`, href: `/admin/products` };
    }
    if (type === "user") {
      const u = userMap?.get(entityId);
      const name = details.displayName ?? u?.displayName;
      if (name) return { label: `User: ${name}`, href: `/admin/users` };
      return { label: `User #${entityId.slice(0, 8)}`, href: `/admin/users` };
    }
  } catch {
    /* fallback */
  }
  return { label: `${entityType}: ${entityId.slice(0, 8)}` };
}

/**
 * Risk classification by exact audit action name. Any action not listed is STANDARD.
 * HIGH: access, role, permission and credential changes, irreversible deletions, anonymization,
 * auth cutover operations, and exports. MEDIUM: money, capacity, visibility and record-merging edits.
 * Legacy aliases keep historical rows written under older action names classified the same way.
 */
export const AUDIT_ACTION_SEVERITY: Readonly<Record<string, Exclude<AuditSeverity, "STANDARD">>> = {
  "user.created": "HIGH",
  "user.role_updated": "HIGH",
  "user.permission_granted": "HIGH",
  "user.permission_revoked": "HIGH",
  "user.permissions_reset_to_default": "HIGH",
  "user.activated": "HIGH",
  "user.suspended": "HIGH",
  "user.password_changed": "HIGH",
  "user.temporary_password_issued": "HIGH",
  "user.temporary_password_regenerated": "HIGH",
  "customer.anonymized": "HIGH",
  "order.permanently_deleted": "HIGH",
  "product.deleted": "HIGH",
  "package.deleted": "HIGH",
  "payment_method.deleted": "HIGH",
  "media.deleted": "HIGH",
  "harvest_season.deleted": "HIGH",
  "review.deleted": "HIGH",
  "auth.canary_rotated": "HIGH",
  "auth.cutover_executed": "HIGH",
  "auth.cutover_lock_recovered": "HIGH",
  // Legacy aliases.
  "user.grant_permission": "HIGH",
  "user.assign_permission": "HIGH",
  "user.change_role": "HIGH",
  "user.permissions_reset": "HIGH",
  "user.password_reset": "HIGH",
  "customer.anonymize": "HIGH",
  "orders.export": "HIGH",
  "settings.update": "HIGH",

  "order.pricing_updated": "MEDIUM",
  "order.season_link_changed": "MEDIUM",
  "order.refund_recorded": "MEDIUM",
  "order.delivery_fee_set": "MEDIUM",
  "order.archived": "MEDIUM",
  "product.archived": "MEDIUM",
  "sold_out.set": "MEDIUM",
  "sold_out.cleared": "MEDIUM",
  "customer.merged": "MEDIUM",
  "review.rejected": "MEDIUM",
  // Legacy aliases.
  "order.price_override": "MEDIUM",
  "order.refund": "MEDIUM",
};

export function getAuditSeverity(action: string): AuditSeverity {
  return AUDIT_ACTION_SEVERITY[action.toLowerCase()] ?? "STANDARD";
}

/** Entity types per category; any other entity type is SYSTEM. */
const AUDIT_CATEGORY_ENTITY_TYPES: Readonly<Record<Exclude<AuditCategory, "SYSTEM">, readonly string[]>> = {
  ORDERS: ["order"],
  USERS: ["user", "permission", "role"],
  CUSTOMERS: ["customer"],
  AVAILABILITY: ["product", "availability", "package"],
};

export function getAuditCategory(entityType: string): AuditCategory {
  const type = entityType.toLowerCase();
  const match = Object.entries(AUDIT_CATEGORY_ENTITY_TYPES).find(([, types]) => types.includes(type));
  return (match?.[0] as AuditCategory | undefined) ?? "SYSTEM";
}

function severityCondition(severity: AuditSeverity): SQL {
  const action = sql`lower(${auditEntries.action})`;
  const classified = Object.keys(AUDIT_ACTION_SEVERITY);
  if (severity === "STANDARD") return notInArray(action, classified);
  return inArray(action, classified.filter((name) => AUDIT_ACTION_SEVERITY[name] === severity));
}

function categoryCondition(category: AuditCategory): SQL {
  const type = sql`lower(${auditEntries.entityType})`;
  if (category === "SYSTEM") return notInArray(type, Object.values(AUDIT_CATEGORY_ENTITY_TYPES).flat());
  return inArray(type, AUDIT_CATEGORY_ENTITY_TYPES[category]);
}

/** Details the reader may not see do not match either, so a search cannot find them out. */
function searchCondition(search: string, access: AuditAccess): SQL {
  const pattern = `%${search.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const hiddenTypes = Object.keys(DETAIL_PERMISSIONS).filter((type) => missingDetailPermission(type, access));
  const details = hiddenTypes.length ? sql`case when ${inArray(sql`lower(${auditEntries.entityType})`, hiddenTypes)} then '' else ${auditEntries.detailsJson} end` : sql`${auditEntries.detailsJson}`;
  const text = sql`${auditEntries.actor} || ' ' || ${auditEntries.action} || ' ' || ${auditEntries.entityType} || ' ' || ${auditEntries.entityId} || ' ' || ${details}`;
  return sql`lower(${text}) like ${pattern} escape '\\'`;
}

const DATE_RANGE_MS: Record<Exclude<AuditDateRange, "all">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

export function parseAuditDiff(detailsJson: string): AuditDiff {
  try {
    const parsed = JSON.parse(detailsJson);
    const correlationId = parsed.correlationId ?? parsed.traceId ?? parsed.requestId ?? undefined;
    const result: AuditDiff = {
      summary: parsed.summary ?? parsed.message ?? parsed.action ?? "System action recorded",
      reason: parsed.reason ?? parsed.moderationReason ?? parsed.notes ?? undefined,
      correlationId,
      rawPayload: parsed,
    };

    if (parsed.before || parsed.after) {
      result.before = parsed.before;
      result.after = parsed.after;
      const keys = new Set([...Object.keys(parsed.before ?? {}), ...Object.keys(parsed.after ?? {})]);
      const changes: Array<{ field: string; oldVal: unknown; newVal: unknown }> = [];

      for (const key of keys) {
        const oldV = parsed.before?.[key];
        const newV = parsed.after?.[key];
        if (JSON.stringify(oldV) !== JSON.stringify(newV)) {
          changes.push({ field: key, oldVal: oldV, newVal: newV });
        }
      }
      result.changes = changes;
    } else {
      // Look for standard before/after patterns in flat payloads
      const changes: Array<{ field: string; oldVal: unknown; newVal: unknown }> = [];
      for (const [key, val] of Object.entries(parsed)) {
        if (key === "summary" || key === "reason" || key === "correlationId" || key === "traceId") continue;
        if (key.endsWith("Before") || key.endsWith("Old")) {
          const baseKey = key.replace(/(Before|Old)$/, "");
          const afterKey = `${baseKey}After` in parsed ? `${baseKey}After` : `${baseKey}New`;
          if (afterKey in parsed) {
            changes.push({ field: baseKey, oldVal: val, newVal: parsed[afterKey] });
          }
        }
      }
      if (changes.length > 0) {
        result.changes = changes;
      }
    }

    return result;
  } catch {
    return {
      summary: detailsJson || "Action logged",
      rawPayload: { raw: detailsJson },
    };
  }
}

export async function getAuditMetrics(database: Database) {
  const shopId = env().SHOP_ID;
  const sevenDaysAgo = new Date(Date.now() - DATE_RANGE_MS["7d"]).toISOString();
  const countWhere = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);

  const [row] = await database
    .select({
      total7Days: count(),
      highRisk: countWhere(severityCondition("HIGH")),
      sensitiveEdits: countWhere(severityCondition("MEDIUM")),
      failedLogins: countWhere(sql`instr(lower(${auditEntries.action}), 'failed_login') > 0 or instr(lower(${auditEntries.action}), 'auth_fail') > 0`),
    })
    .from(auditEntries)
    .where(and(eq(auditEntries.shopId, shopId), gte(auditEntries.createdAt, sevenDaysAgo)));

  const { total7Days = 0, highRisk = 0, sensitiveEdits = 0, failedLogins = 0 } = row ?? {};
  return {
    highRisk,
    sensitiveEdits,
    opsActions: total7Days - highRisk - sensitiveEdits,
    failedLogins,
    total7Days,
  };
}

export type AuditFilters = {
  search?: string;
  severity?: AuditSeverity | "ALL";
  category?: AuditCategory | "ALL";
  actor?: string;
  dateRange?: AuditDateRange;
};

function auditFilterWhere(shopId: string, access: AuditAccess, filters?: AuditFilters) {
  const conditions: SQL[] = [eq(auditEntries.shopId, shopId)];
  if (filters?.dateRange && filters.dateRange !== "all") {
    conditions.push(gte(auditEntries.createdAt, new Date(Date.now() - DATE_RANGE_MS[filters.dateRange]).toISOString()));
  }
  if (filters?.severity && filters.severity !== "ALL") conditions.push(severityCondition(filters.severity));
  if (filters?.category && filters.category !== "ALL") conditions.push(categoryCondition(filters.category));
  if (filters?.actor && filters.actor !== "ALL") conditions.push(eq(auditEntries.actor, filters.actor));
  if (filters?.search) conditions.push(searchCondition(filters.search, access));
  return and(...conditions);
}

const newestFirst = [desc(auditEntries.createdAt), desc(auditEntries.id)];

async function formatAuditRows(database: Database, shopId: string, access: AuditAccess, rows: Array<typeof auditEntries.$inferSelect>): Promise<FormattedAuditItem[]> {
  // Load lookup rows only for the entities in these rows.
  const idsOfType = (type: string) => [...new Set(rows.filter((entry) => entry.entityType.toLowerCase() === type).map((entry) => entry.entityId))];
  const userIds = [...new Set([...rows.map((entry) => entry.actor), ...idsOfType("user")])];
  // Writers record the actor as a user ID or as the user's email; resolve both against current users.
  const actorEmails = [...new Set(rows.map((entry) => entry.actor).filter((actor) => actor.includes("@")).map(normalizeEmail))];
  const orderIds = idsOfType("order");
  const customerIds = access.customers ? idsOfType("customer") : [];
  const productIds = idsOfType("product");
  const [pageUsers, pageOrders, pageCustomers, pageProducts] = await Promise.all([
    userIds.length ? database.select().from(users).where(and(eq(users.shopId, shopId), or(inArray(users.id, userIds), actorEmails.length ? inArray(sql`lower(${users.email})`, actorEmails) : undefined))) : [],
    orderIds.length ? database.select({ id: orders.id, publicReference: orders.publicReference }).from(orders).where(and(eq(orders.shopId, shopId), inArray(orders.id, orderIds))) : [],
    customerIds.length ? database.select({ id: customers.id, name: customers.name, email: customers.email }).from(customers).where(and(eq(customers.shopId, shopId), inArray(customers.id, customerIds))) : [],
    productIds.length ? database.select({ id: products.id, nameFi: products.nameFi }).from(products).where(and(eq(products.shopId, shopId), inArray(products.id, productIds))) : [],
  ]);

  const userMap = new Map(pageUsers.map((u) => [u.id, u]));
  const usersByEmail = new Map(pageUsers.flatMap((u) => (u.email ? [[normalizeEmail(u.email), u] as const] : [])));
  const findActorUser = (actor: string) => userMap.get(actor) ?? (actor.includes("@") ? usersByEmail.get(normalizeEmail(actor)) : undefined);
  const orderMap = new Map(pageOrders.map((o) => [o.id, o.publicReference]));
  const customerMap = new Map(pageCustomers.map((c) => [c.id, c]));
  const productMap = new Map(pageProducts.map((p) => [p.id, p.nameFi]));

  return rows.map((entry) => {
    const matchedUser = findActorUser(entry.actor);
    const missing = missingDetailPermission(entry.entityType, access);
    const detailsJson = missing ? "{}" : entry.detailsJson;
    const actionMeta = formatAuditActionTitle(entry.action);
    const actorInfo = formatAuditActor(entry.actor, matchedUser);
    const targetInfo = resolveAuditTargetLabel(
      entry.entityType,
      entry.entityId,
      // An order's number is not hidden, and a deleted order has it only here.
      entry.entityType.toLowerCase() === "order" ? entry.detailsJson : detailsJson,
      orderMap,
      customerMap,
      productMap,
      userMap
    );
    const diff: AuditDiff = missing ? { summary: `Details are hidden. They need the permission “${permissionLabel(missing)}”.`, hidden: true } : parseAuditDiff(detailsJson);

    return {
      ...entry,
      detailsJson,
      actorDisplayName: matchedUser?.displayName ?? entry.actor,
      actorEmail: matchedUser?.email ?? undefined,
      actorInfo,
      actionTitle: actionMeta.title,
      actionIcon: actionMeta.icon,
      targetInfo,
      severity: getAuditSeverity(entry.action),
      category: getAuditCategory(entry.entityType),
      diff,
      correlationId: diff.correlationId,
    };
  });
}

export async function listAuditEntries(database: Database, access: AuditAccess, filters?: AuditFilters & { page?: number; limit?: number }) {
  const shopId = env().SHOP_ID;
  const page = filters?.page ?? 1;
  const limit = filters?.limit ?? 15;
  const where = auditFilterWhere(shopId, access, filters);

  const [rows, [totalRow], actorRows] = await Promise.all([
    database.select().from(auditEntries).where(where).orderBy(...newestFirst).limit(limit).offset((page - 1) * limit),
    database.select({ total: count() }).from(auditEntries).where(where),
    database.selectDistinct({ actor: auditEntries.actor }).from(auditEntries).where(eq(auditEntries.shopId, shopId)).orderBy(auditEntries.actor),
  ]);
  const total = totalRow?.total ?? 0;

  return {
    items: await formatAuditRows(database, shopId, access, rows),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
    actors: actorRows.map((row) => row.actor),
  };
}

/**
 * Yields every matching entry, newest first, in batches. Keyset pagination on (createdAt, id) keeps
 * batches consistent when new entries are written during the export: they sort before the cursor and
 * are excluded, and no existing entry is skipped or repeated.
 */
export async function* exportAuditEntries(database: Database, access: AuditAccess, filters?: AuditFilters, batchSize = 500): AsyncGenerator<FormattedAuditItem[]> {
  const shopId = env().SHOP_ID;
  const where = auditFilterWhere(shopId, access, filters);
  let cursor: { createdAt: string; id: string } | undefined;
  for (;;) {
    const afterCursor = cursor && or(lt(auditEntries.createdAt, cursor.createdAt), and(eq(auditEntries.createdAt, cursor.createdAt), lt(auditEntries.id, cursor.id)));
    const rows = await database.select().from(auditEntries).where(and(where, afterCursor)).orderBy(...newestFirst).limit(batchSize);
    if (rows.length > 0) yield await formatAuditRows(database, shopId, access, rows);
    if (rows.length < batchSize) return;
    const last = rows[rows.length - 1]!;
    cursor = { createdAt: last.createdAt, id: last.id };
  }
}
