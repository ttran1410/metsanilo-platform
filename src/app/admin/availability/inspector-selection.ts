import type { RowMask } from "@/domain/availability-resolver";
import { isCapacityReleasingStatus } from "@/domain/order-transitions";
import type { DateOrdersEntry } from "./dialogs/date-inspector-drawer";

export type AvailabilityInspectorSelection = {
  businessDate: string;
  availabilityId?: string;
};

type AvailabilityRowLike = {
  availability: {
    id: string;
    businessDate: string;
    seasonId: string | null;
  };
  mask: RowMask | null;
};

/** Whether customers can ever buy from this row: after the cutover, not from an old row without a harvest either (#854). */
export const canSell = (row: AvailabilityRowLike, sharedSeasonsEnforced: boolean) => row.mask === null && !(sharedSeasonsEnforced && row.availability.seasonId === null);

/** Shown in the day panel and the capacity dialog for a row that `canSell` rejects. */
export const NOT_SOLD_FROM_NOTICE = "Customers do not buy from this row, so changing it does not open or close sales on this date.";

/** The row the day's actions change: the one customers buy from, never another row of the date (#722). */
export function dayActionRow<TRow extends AvailabilityRowLike>(dayRows: readonly TRow[]): TRow | null {
  return dayRows.find((row) => row.mask === null) ?? null;
}

/** Why customers cannot order from any row of a day that has rows. */
export function daySaleBlock(dayRows: readonly AvailabilityRowLike[], sharedSeasonsEnforced: boolean): string | null {
  if (!dayRows.length || dayRows.some((row) => canSell(row, sharedSeasonsEnforced))) return null;
  const masks = new Set(dayRows.map((row) => row.mask));
  if (masks.has("AMBIGUOUS")) return "More than one harvest covers this date. Correct the harvest dates first.";
  if (masks.has("HARVEST_COVERS")) return "The harvest has no capacity on this date yet. Plan capacity to open it.";
  return "No harvest covers this date.";
}

export function resolveInspectedAvailabilityRow<TRow extends AvailabilityRowLike>(
  rows: readonly TRow[],
  selection: AvailabilityInspectorSelection | null,
): TRow | null {
  if (!selection) return null;

  const dateRows = rows.filter((row) => row.availability.businessDate === selection.businessDate);
  if (selection.availabilityId) {
    return dateRows.find((row) => row.availability.id === selection.availabilityId) ?? null;
  }

  return dayActionRow(dateRows);
}

export function filterInspectorOrdersForProduct(
  dateOrders: DateOrdersEntry | undefined,
  productId: string,
): DateOrdersEntry | undefined {
  if (!dateOrders) return undefined;

  const orders = dateOrders.orders.filter((order) => order.productId === productId);
  const counted = orders.filter((order) => !isCapacityReleasingStatus(order.status));
  const pickupOrders = counted.filter((order) => order.fulfillmentMethod === "PICKUP");
  const deliveryOrders = counted.filter((order) => order.fulfillmentMethod === "DELIVERY");
  return {
    pickupVolumeMl: pickupOrders.reduce((total, order) => total + order.volumeMl, 0),
    pickupCount: pickupOrders.length,
    deliveryVolumeMl: deliveryOrders.reduce((total, order) => total + order.volumeMl, 0),
    deliveryCount: deliveryOrders.length,
    totalRevenueCents: dateOrders.totalRevenueCents === null ? null : dateOrders.productRevenueCents[productId] ?? 0,
    productRevenueCents: dateOrders.productRevenueCents,
    orders,
  };
}
