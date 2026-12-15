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

function compareStableOrder(a: AdminOrderSortRecord, b: AdminOrderSortRecord) {
  return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

function compareSelectedField(a: AdminOrderSortRecord, b: AdminOrderSortRecord, sort: AdminOrdersSort) {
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
  } else {
    comparison = a.status < b.status ? -1 : a.status > b.status ? 1 : 0;
  }
  if (comparison !== 0) return sort.direction === "asc" ? comparison : -comparison;
  return compareStableOrder(a, b);
}

export function sortAdminOrders<T extends AdminOrderSortRecord>(orders: T[], sort: AdminOrdersSort, urgencyFirst = false) {
  const now = new Date();
  return [...orders].sort((a, b) => {
    if (urgencyFirst) {
      const urgencyComparison = orderTriageScore(b, now) - orderTriageScore(a, now);
      if (urgencyComparison !== 0) return urgencyComparison;
    }
    return compareSelectedField(a, b, sort);
  });
}