import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { and, count, desc, eq, gte, inArray, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, customers, harvestSeasons, orders, packages, products, reviews, seasons, users } from "@/db/schema";
import { normalizeEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { permissionLabel, type Permission } from "@/lib/permissions";
import { AUDIT_VIEW_ACTIONS, auditActionTitle } from "./audit-actions";
import type { AuditCategory, AuditDateRange, AuditView } from "./audit-query";
import { PAYMENT_METHOD_NAMES } from "./payment-method-names";
import type { PaymentMethod } from "./payment-methods";
import { withoutFields } from "./without-fields";

export type { AuditCategory, AuditDateRange } from "./audit-query";

/** How much a change matters, for the exported file. */
export type AuditSeverity = "HIGH" | "MEDIUM" | "STANDARD";

/** Whose data the reader may see: `customers.read`, `orders.read` (#1051), `pickers.read`, `waiting_list.read`, `inbox.read` and `picking.pay`. */
export type AuditAccess = { customers: boolean; orders: boolean; pickers: boolean; waitingList: boolean; inbox: boolean; purchases: boolean };

const DETAIL_PERMISSIONS: Readonly<Record<string, { access: keyof AuditAccess; permission: Permission }>> = {
  customer: { access: "customers", permission: "customers.read" },
  order: { access: "orders", permission: "orders.read" },
  picker: { access: "pickers", permission: "pickers.read" },
  // An answer names a picker by ID (#1189).
  picking_trip: { access: "pickers", permission: "pickers.read" },
  // What the shop owes and paid (#1191).
  berry_purchase: { access: "purchases", permission: "picking.pay" },
  waiting_list_entry: { access: "waitingList", permission: "waiting_list.read" },
  conversation: { access: "inbox", permission: "inbox.read" },
};

/** The permission the reader lacks for this entry's details, if any. The entry itself is always shown. */
function missingDetailPermission(entityType: string, access: AuditAccess): Permission | undefined {
  const needed = DETAIL_PERMISSIONS[entityType.toLowerCase()];
  return needed && !access[needed.access] ? needed.permission : undefined;
}

export type AuditChange = { field: string; oldVal: unknown; newVal: unknown };

export interface AuditDiff {
  summary: string;
  reason?: string;
  correlationId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changes?: AuditChange[];
  /** Fields that changed, when the entry did not keep their values. */
  changedFields?: string[];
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

/** Only in the exported file: the log has the person in `actorInfo` and the details in `diff` (#963). */
const EXPORT_ONLY_FIELDS = ["actor", "actorDisplayName", "actorEmail", "category", "correlationId", "detailsJson", "severity"] as const;
export type AuditListItem = Omit<FormattedAuditItem, (typeof EXPORT_ONLY_FIELDS)[number]>;

export function formatAuditActor(
  actor: string,
  matchedUser?: { displayName: string; email?: string | null; role: string }
) {
  const norm = actor.toLowerCase().trim();
  if (norm === "system" || norm === "webhook" || norm.includes("cron")) {
    return { name: "System", type: "SYSTEM" as const };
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

type AuditTarget = { label: string; href?: string };
type AuditRow = typeof auditEntries.$inferSelect;
const targetKey = (type: string, id: string) => `${type.toLowerCase()}:${id}`;
const dayLabel = (businessDate: string) => new Date(`${businessDate}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function parseDetails(detailsJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(detailsJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Names and addresses of the records in these rows that still exist. A deleted record has none, so nothing links to it. */
async function loadTargets(database: Database, shopId: string, access: AuditAccess, rows: AuditRow[]) {
  const idsOf = (type: string) => [...new Set(rows.filter((row) => row.entityType.toLowerCase() === type).map((row) => row.entityId))];
  const load = async <Row>(type: string, read: (ids: string[]) => Promise<Row[]>) => { const ids = idsOf(type); return ids.length ? read(ids) : []; };
  const product = { productId: products.id, product: products.nameEn };
  const [ofOrders, ofCustomers, ofUsers, ofProducts, ofPackages, ofDays, ofSeasons, ofHarvests, ofReviews] = await Promise.all([
    load("order", (ids) => database.select({ id: orders.id, reference: orders.publicReference }).from(orders).where(and(eq(orders.shopId, shopId), inArray(orders.id, ids)))),
    access.customers ? load("customer", (ids) => database.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.shopId, shopId), inArray(customers.id, ids)))) : [],
    load("user", (ids) => database.select({ id: users.id, name: users.displayName }).from(users).where(and(eq(users.shopId, shopId), inArray(users.id, ids)))),
    load("product", (ids) => database.select({ id: products.id, name: products.nameEn }).from(products).where(and(eq(products.shopId, shopId), inArray(products.id, ids)))),
    load("package", (ids) => database.select({ id: packages.id, name: packages.labelEn, ...product }).from(packages).innerJoin(products, eq(products.id, packages.productId)).where(and(eq(packages.shopId, shopId), inArray(packages.id, ids)))),
    load("availability", (ids) => database.select({ id: availability.id, date: availability.businessDate, ...product }).from(availability).innerJoin(products, eq(products.id, availability.productId)).where(and(eq(availability.shopId, shopId), inArray(availability.id, ids)))),
    load("season", (ids) => database.select({ id: seasons.id, name: seasons.nameEn }).from(seasons).where(and(eq(seasons.shopId, shopId), inArray(seasons.id, ids)))),
    load("harvest_season", (ids) => database.select({ id: harvestSeasons.id, name: harvestSeasons.nameEn, seasonId: harvestSeasons.sharedSeasonId, ...product }).from(harvestSeasons).innerJoin(products, eq(products.id, harvestSeasons.productId)).where(and(eq(harvestSeasons.shopId, shopId), inArray(harvestSeasons.id, ids)))),
    load("review", (ids) => database.select({ id: reviews.id }).from(reviews).where(and(eq(reviews.shopId, shopId), inArray(reviews.id, ids)))),
  ]);
  const targets = new Map<string, AuditTarget>();
  // Most entries of a deleted order keep only its ID. The ones that created or deleted it keep its number.
  const existing = new Set(ofOrders.map(({ id }) => id));
  const deleted = idsOf("order").filter((id) => !existing.has(id));
  const kept = deleted.length ? await database.select({ id: auditEntries.entityId, detailsJson: auditEntries.detailsJson }).from(auditEntries)
    .where(and(eq(auditEntries.shopId, shopId), inArray(auditEntries.entityId, deleted), inArray(auditEntries.action, ["order.created", "order.permanently_deleted", "order.deleted"]))) : [];
  for (const { id, detailsJson } of kept) {
    const details = parseDetails(detailsJson);
    const number = details.publicReference ?? details.reference;
    if (typeof number === "string" && number) targets.set(targetKey("order", id), { label: number });
  }
  const add = (type: string, id: string, label: string, href: string) => targets.set(targetKey(type, id), { label, href });
  for (const row of ofOrders) add("order", row.id, row.reference, `/admin/orders/${row.id}`);
  for (const row of ofCustomers) add("customer", row.id, row.name, `/admin/customers/${row.id}`);
  for (const row of ofUsers) add("user", row.id, row.name, `/admin/users?open=${encodeURIComponent(row.id)}`);
  for (const row of ofProducts) add("product", row.id, row.name, `/admin/products/${row.id}`);
  for (const row of ofPackages) add("package", row.id, `${row.product}, ${row.name}`, `/admin/products/${row.productId}`);
  for (const row of ofDays) add("availability", row.id, `${row.product}, ${dayLabel(row.date)}`, `/admin/availability?startDate=${row.date}&productId=${encodeURIComponent(row.productId)}`);
  for (const row of ofSeasons) add("season", row.id, row.name, `/admin/seasons?open=${encodeURIComponent(row.id)}`);
  for (const row of ofHarvests) add("harvest_season", row.id, `${row.product}, ${row.name}`, row.seasonId ? `/admin/seasons?open=${encodeURIComponent(row.seasonId)}` : `/admin/products/${row.productId}`);
  for (const row of ofReviews) add("review", row.id, `Review ${row.id.slice(0, 8)}`, `/admin/reviews?open=${encodeURIComponent(row.id)}`);
  return targets;
}

/** What a record without a name of its own is called. */
const ENTITY_NAMES: Readonly<Record<string, string>> = {
  order: "Order", customer: "Customer", user: "User", product: "Product", package: "Package", availability: "Day", season: "Season", harvest_season: "Harvest", review: "Review", picker: "Picker", waiting_list_entry: "Place in line", conversation: "Conversation",
  picker_price: "Picker price", picker_levels: "Picker levels", picking_trip: "Picking trip", berry_purchase: "Purchase",
  shop: "Shop", storefront_theme: "Storefront theme", notification: "Notifications", automation_run: "Daily run", shop_payment_method: "Payment method",
  data_cleanup: "Storage times", chat_answer: "Chat answer", chat_question: "Chat question",
};

function auditTarget(row: AuditRow, targets: Map<string, AuditTarget>, details: Record<string, unknown>): AuditTarget {
  const found = targets.get(targetKey(row.entityType, row.entityId));
  if (found) return found;
  const type = row.entityType.toLowerCase();
  // A cleanup has no record of its own. The times it followed are in Settings (#1194).
  if (type === "data_cleanup") return { label: ENTITY_NAMES[type], href: "/admin/settings?section=data" };
  if (type === "picking_trip") return { label: ENTITY_NAMES[type], href: `/admin/pickers/trips?open=${encodeURIComponent(row.entityId)}` };
  // These are about many purchases, so there is none to open.
  if (row.action === "berry_purchase.list_downloaded" || row.action === "berry_purchase.old_deleted") return { label: "Purchases", href: "/admin/pickers/to-pay" };
  if (type === "berry_purchase") return { label: ENTITY_NAMES[type], href: `/admin/pickers/to-pay?open=${encodeURIComponent(row.entityId)}` };
  if (type === "picker_levels") return { label: ENTITY_NAMES[type], href: "/admin/settings?section=pickerPrices" };
  if (type === "picker_price") return { label: typeof details.nameEn === "string" && details.nameEn ? details.nameEn : ENTITY_NAMES[type], href: "/admin/settings?section=pickerPrices" };
  if (type === "shop_payment_method") {
    const method = [row.entityId, details.method].find((value): value is PaymentMethod => typeof value === "string" && Object.hasOwn(PAYMENT_METHOD_NAMES, value));
    return { label: method ? PAYMENT_METHOD_NAMES[method] : ENTITY_NAMES[type] };
  }
  // A deleted record has its name only here.
  const values = (details.before ?? details.after ?? {}) as Record<string, unknown>;
  const kept = type === "order" ? details.publicReference ?? details.reference : details.nameEn ?? details.productName ?? values.nameEn ?? values.labelEn;
  if (typeof kept === "string" && kept) return { label: kept };
  const name = ENTITY_NAMES[type] ?? row.entityType.replaceAll("_", " ");
  return { label: ["shop", "storefront_theme", "notification", "automation_run"].includes(type) ? name : `${name} ${row.entityId.slice(0, 8)}` };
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
  "picker.deleted": "HIGH",
  "picker.old_deleted": "HIGH",
  "berry_purchase.list_downloaded": "HIGH",
  "berry_purchase.old_deleted": "HIGH",
  "waiting_list.deleted": "HIGH",
  "conversation.deleted": "HIGH",
  "contact.blocked": "HIGH",
  "chat_answer.deleted": "HIGH",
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
  "berry_purchase.cancelled": "MEDIUM",
  // Legacy aliases.
  "order.price_override": "MEDIUM",
  "order.refund": "MEDIUM",
};

export function getAuditSeverity(action: string): AuditSeverity {
  return AUDIT_ACTION_SEVERITY[action.toLowerCase()] ?? "STANDARD";
}

/** Entity types per category; any other entity type is SYSTEM. */
const AUDIT_CATEGORY_ENTITY_TYPES: Readonly<Record<Exclude<AuditCategory, "SYSTEM">, readonly string[]>> = {
  ORDERS: ["order", "waiting_list_entry"],
  USERS: ["user", "permission", "role"],
  CUSTOMERS: ["customer", "conversation"],
  PICKERS: ["picker", "picker_price", "picker_levels", "picking_trip", "berry_purchase"],
  AVAILABILITY: ["product", "availability", "package", "season", "harvest_season"],
};

export function getAuditCategory(entityType: string): AuditCategory {
  const type = entityType.toLowerCase();
  const match = Object.entries(AUDIT_CATEGORY_ENTITY_TYPES).find(([, types]) => types.includes(type));
  return (match?.[0] as AuditCategory | undefined) ?? "SYSTEM";
}

function categoryCondition(category: AuditCategory): SQL {
  const type = sql`lower(${auditEntries.entityType})`;
  if (category === "SYSTEM") return notInArray(type, Object.values(AUDIT_CATEGORY_ENTITY_TYPES).flat());
  return inArray(type, AUDIT_CATEGORY_ENTITY_TYPES[category]);
}

/**
 * Finds the text of an entry, the number of its order, and the people in it by name or email. Details the reader may
 * not see do not match either, so a search cannot find them out.
 */
function searchCondition(shopId: string, search: string, access: AuditAccess): SQL {
  const pattern = `%${search.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const matches = (value: SQL | SQLiteColumn) => sql`lower(${value}) like ${pattern} escape '\\'`;
  const type = sql`lower(${auditEntries.entityType})`;
  const hiddenTypes = Object.keys(DETAIL_PERMISSIONS).filter((name) => missingDetailPermission(name, access));
  const details = hiddenTypes.length ? sql`case when ${inArray(type, hiddenTypes)} then '' else ${auditEntries.detailsJson} end` : sql`${auditEntries.detailsJson}`;
  const text = sql`${auditEntries.id} || ' ' || ${auditEntries.actor} || ' ' || ${auditEntries.action} || ' ' || ${auditEntries.entityType} || ' ' || ${auditEntries.entityId} || ' ' || ${details}`;
  const people = and(eq(users.shopId, shopId), or(matches(users.displayName), matches(users.email)));
  return or(
    matches(text),
    sql`(${type} = 'order' and ${auditEntries.entityId} in (select ${orders.id} from ${orders} where ${and(eq(orders.shopId, shopId), matches(orders.publicReference))}))`,
    sql`${auditEntries.actor} in (select ${users.id} from ${users} where ${people})`,
    sql`lower(${auditEntries.actor}) in (select lower(${users.email}) from ${users} where ${people})`,
    sql`(${type} = 'user' and ${auditEntries.entityId} in (select ${users.id} from ${users} where ${people}))`,
    access.customers ? sql`(${type} = 'customer' and ${auditEntries.entityId} in (select ${customers.id} from ${customers} where ${and(eq(customers.shopId, shopId), matches(customers.name))}))` : undefined,
  )!;
}

/** Entries name a person by user ID or, on older rows, by email. */
function actorCondition(shopId: string, actor: string): SQL {
  return or(eq(auditEntries.actor, actor), sql`lower(${auditEntries.actor}) = (select lower(${users.email}) from ${users} where ${and(eq(users.shopId, shopId), eq(users.id, actor))})`)!;
}

const DATE_RANGE_MS: Record<Exclude<AuditDateRange, "all">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Pairs in one flat object: `priceBefore`/`priceAfter`, `priceOld`/`priceNew`, `fromMl`/`toMl`, and a plain `from`/`to`, whose field is "value". */
function flatChanges(details: Record<string, unknown>): AuditChange[] {
  return Object.entries(details).flatMap(([key, oldVal]) => {
    const suffixed = /^(.+)(Before|Old)$/.exec(key);
    const prefixed = /^from([A-Z].*)?$/.exec(key);
    const [field, others] = suffixed ? [suffixed[1], [`${suffixed[1]}After`, `${suffixed[1]}New`]]
      : prefixed ? [prefixed[1] ? prefixed[1][0].toLowerCase() + prefixed[1].slice(1) : "value", [`to${prefixed[1] ?? ""}`]]
        : ["", []];
    const other = others.find((name) => name in details);
    return other && JSON.stringify(oldVal) !== JSON.stringify(details[other]) ? [{ field, oldVal, newVal: details[other] }] : [];
  });
}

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

    // Older product edits call the two states `from` and `to`.
    const wholeStates = isRecord(parsed.from) && isRecord(parsed.to);
    const before = parsed.before ?? (wholeStates ? parsed.from : undefined);
    const after = parsed.after ?? (wholeStates ? parsed.to : undefined);
    if (before || after) {
      result.before = before;
      result.after = after;
      const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
      const changes: AuditChange[] = [];

      for (const key of keys) {
        const oldV = before?.[key];
        const newV = after?.[key];
        if (JSON.stringify(oldV) !== JSON.stringify(newV)) {
          changes.push({ field: key, oldVal: oldV, newVal: newV });
        }
      }
      result.changes = changes;
    } else {
      // Older package edits store `changedFields: { priceCents: [4000, 3500] }`.
      const pairs = isRecord(parsed.changedFields) ? Object.entries(parsed.changedFields).flatMap(([field, pair]) => Array.isArray(pair) && pair.length === 2 && JSON.stringify(pair[0]) !== JSON.stringify(pair[1]) ? [{ field, oldVal: pair[0], newVal: pair[1] }] : []) : [];
      result.changes = [...pairs, ...flatChanges(parsed)];
      if (!result.changes.length) delete result.changes;
    }
    if (Array.isArray(parsed.changedFields)) result.changedFields = parsed.changedFields.filter((field: unknown) => typeof field === "string");

    return result;
  } catch {
    return {
      summary: detailsJson || "Action logged",
      rawPayload: { raw: detailsJson },
    };
  }
}

export type AuditFilters = {
  search?: string;
  view?: AuditView;
  category?: AuditCategory | "ALL";
  actor?: string;
  dateRange?: AuditDateRange;
};

function auditFilterWhere(shopId: string, access: AuditAccess, filters?: AuditFilters) {
  const conditions: SQL[] = [eq(auditEntries.shopId, shopId)];
  if (filters?.dateRange && filters.dateRange !== "all") {
    conditions.push(gte(auditEntries.createdAt, new Date(Date.now() - DATE_RANGE_MS[filters.dateRange]).toISOString()));
  }
  if (filters?.view && filters.view !== "all") conditions.push(inArray(sql`lower(${auditEntries.action})`, [...AUDIT_VIEW_ACTIONS[filters.view]]));
  if (filters?.category && filters.category !== "ALL") conditions.push(categoryCondition(filters.category));
  if (filters?.actor && filters.actor !== "ALL") conditions.push(actorCondition(shopId, filters.actor));
  if (filters?.search) conditions.push(searchCondition(shopId, filters.search, access));
  return and(...conditions);
}

const newestFirst = [desc(auditEntries.createdAt), desc(auditEntries.id)];

async function loadActors(database: Database, shopId: string, actors: string[]) {
  const emails = [...new Set(actors.filter((actor) => actor.includes("@")).map(normalizeEmail))];
  const found = actors.length ? await database.select({ id: users.id, email: users.email, displayName: users.displayName, role: users.role }).from(users)
    .where(and(eq(users.shopId, shopId), or(inArray(users.id, [...new Set(actors)]), emails.length ? inArray(sql`lower(${users.email})`, emails) : undefined))) : [];
  const byId = new Map(found.map((user) => [user.id, user]));
  const byEmail = new Map(found.flatMap((user) => (user.email ? [[normalizeEmail(user.email), user] as const] : [])));
  return (actor: string) => byId.get(actor) ?? (actor.includes("@") ? byEmail.get(normalizeEmail(actor)) : undefined);
}

async function formatAuditRows(database: Database, shopId: string, access: AuditAccess, rows: Array<typeof auditEntries.$inferSelect>): Promise<FormattedAuditItem[]> {
  // Entries hold the person's ID, and older ones their email; resolve both against current users.
  const [findActorUser, targets] = await Promise.all([loadActors(database, shopId, rows.map((entry) => entry.actor)), loadTargets(database, shopId, access, rows)]);

  return rows.map((entry) => {
    const matchedUser = findActorUser(entry.actor);
    const missing = missingDetailPermission(entry.entityType, access);
    const detailsJson = missing ? "{}" : entry.detailsJson;
    const actorInfo = formatAuditActor(entry.actor, matchedUser);
    // An order's number is not hidden, and a deleted order has it only in its details.
    const targetInfo = auditTarget(entry, targets, parseDetails(entry.entityType.toLowerCase() === "order" ? entry.detailsJson : detailsJson));
    const diff: AuditDiff = missing ? { summary: `Details are hidden. They need the permission “${permissionLabel(missing)}”.`, hidden: true } : parseAuditDiff(detailsJson);

    return {
      ...entry,
      detailsJson,
      actorDisplayName: matchedUser?.displayName ?? entry.actor,
      actorEmail: matchedUser?.email ?? undefined,
      actorInfo,
      actionTitle: auditActionTitle(entry.action, parseDetails(detailsJson)),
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
  const findActorUser = await loadActors(database, shopId, actorRows.map(({ actor }) => actor));

  return {
    items: (await formatAuditRows(database, shopId, access, rows)).map((item): AuditListItem => withoutFields(item, EXPORT_ONLY_FIELDS)),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
    /** Each person once, also when older entries name them by email. */
    actors: [...new Map(actorRows.map(({ actor }) => { const user = findActorUser(actor); return [user?.id ?? actor, formatAuditActor(actor, user).name]; }))]
      .map(([value, label]) => ({ value, label })).toSorted((a, b) => a.label.localeCompare(b.label, "fi")),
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
