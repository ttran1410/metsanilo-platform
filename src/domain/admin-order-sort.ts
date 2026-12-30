import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orderSources } from "@/db/schema";
import { ORDER_STATUSES } from "./order-transitions";
import { orderTriageScore, type OrderTriageInput } from "./order-triage";
import type { AdminOrdersSort } from "@/lib/admin-orders-query";

type AdminOrderSortRecord = OrderTriageInput & {
  id: string;
  publicReference: string;
  customerName: string;
  orderSource?: string | null;
  paymentStatus?: string | null;
};

const finnishTextCollator = new Intl.Collator("fi-FI", { sensitivity: "accent" });
const finnishReferenceCollator = new Intl.Collator("fi-FI", { sensitivity: "accent", numeric: true });

export async function loadAdminOrderSourceSortOrder(database: Database, shopId: string) {
  const rows = await database
    .select({ key: orderSources.key, sortOrder: orderSources.sortOrder })
    .from(orderSources)
    .where(eq(orderSources.shopId, shopId));
  return new Map(rows.map(({ key, sortOrder }) => [key, sortOrder]));
}

function compareCreatedAtAndId(a: AdminOrderSortRecord, b: AdminOrderSortRecord) {
  return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareOrderSource(a: AdminOrderSortRecord, b: AdminOrderSortRecord, sourceSortOrderByKey: ReadonlyMap<string, number>) {
  const sourceA = a.orderSource ?? "";
  const sourceB = b.orderSource ?? "";
  const rankA = sourceSortOrderByKey.get(sourceA) ?? Number.MAX_SAFE_INTEGER;
  const rankB = sourceSortOrderByKey.get(sourceB) ?? Number.MAX_SAFE_INTEGER;
  return rankA - rankB || compareText(sourceA, sourceB);
}

function compareFulfillmentTieBreak(a: AdminOrderSortRecord, b: AdminOrderSortRecord, sourceSortOrderByKey: ReadonlyMap<string, number>) {
  return b.createdAt.localeCompare(a.createdAt)
    || finnishTextCollator.compare(a.customerName, b.customerName)
    || compareOrderSource(a, b, sourceSortOrderByKey)
    || a.id.localeCompare(b.id);
}

function compareSelectedField(
  a: AdminOrderSortRecord,
  b: AdminOrderSortRecord,
  sort: AdminOrdersSort,
  sourceSortOrderByKey: ReadonlyMap<string, number>,
) {
  let comparison = 0;
  if (sort.field === "fulfillment") {
    const fulfillmentDateA = (a.fulfillmentDate as string | null) || null;
    const fulfillmentDateB = (b.fulfillmentDate as string | null) || null;
    if (fulfillmentDateA === null && fulfillmentDateB !== null) return 1;
    if (fulfillmentDateA !== null && fulfillmentDateB === null) return -1;
    comparison = (fulfillmentDateA ?? "").localeCompare(fulfillmentDateB ?? "");
  } else if (sort.field === "ref") {
    comparison = finnishReferenceCollator.compare(a.publicReference, b.publicReference);
  } else if (sort.field === "customer") {
    comparison = finnishTextCollator.compare(a.customerName, b.customerName);
  } else if (sort.field === "source") {
    comparison = (a.orderSource ?? "") < (b.orderSource ?? "") ? -1 : (a.orderSource ?? "") > (b.orderSource ?? "") ? 1 : 0;
  } else if (sort.field === "payment") {
    comparison = (a.paymentStatus ?? "") < (b.paymentStatus ?? "") ? -1 : (a.paymentStatus ?? "") > (b.paymentStatus ?? "") ? 1 : 0;
  } else if (sort.field === "stage") {
    // ORDER_STATUSES follows the work: new first, finished and ended orders last.
    const stage = (status: string) => (ORDER_STATUSES as readonly string[]).indexOf(status);
    comparison = stage(a.status) - stage(b.status);
  } else {
    comparison = a.status < b.status ? -1 : a.status > b.status ? 1 : 0;
  }
  if (comparison !== 0) return sort.direction === "asc" ? comparison : -comparison;
  return sort.field === "fulfillment"
    ? compareFulfillmentTieBreak(a, b, sourceSortOrderByKey)
    : compareCreatedAtAndId(a, b);
}

/** With `urgentToday`, the shop's date, the most urgent orders come first. */
export function sortAdminOrders<T extends AdminOrderSortRecord>(
  orders: T[],
  sort: AdminOrdersSort,
  urgentToday: string | null = null,
  sourceSortOrderByKey: ReadonlyMap<string, number> = new Map(),
) {
  const now = new Date();
  return [...orders].sort((a, b) => {
    if (urgentToday) {
      const urgencyComparison = orderTriageScore(b, urgentToday, now) - orderTriageScore(a, urgentToday, now);
      if (urgencyComparison !== 0) return urgencyComparison;
    }
    return compareSelectedField(a, b, sort, sourceSortOrderByKey);
  });
}