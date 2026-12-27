import type { RowMask } from "@/domain/availability-resolver";
import type { DateOrdersEntry } from "./dialogs/date-inspector-drawer";

export type AvailabilityInspectorSelection = {
  businessDate: string;
  availabilityId?: string;
};

type AvailabilityRowLike = {
  availability: {
    id: string;
    businessDate: string;
  };
  mask: RowMask | null;
};

/** The row the day's actions change: the one customers buy from, never another row of the date (#722). */
export function dayActionRow<TRow extends AvailabilityRowLike>(dayRows: readonly TRow[]): TRow | null {
  return dayRows.find((row) => row.mask === null) ?? null;
}

/** Why a day that has rows offers no action. */
export function dayActionBlock(dayRows: readonly AvailabilityRowLike[]): string | null {
  if (!dayRows.length || dayActionRow(dayRows)) return null;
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
  const pickupOrders = orders.filter((order) => order.fulfillmentMethod === "PICKUP");
  const deliveryOrders = orders.filter((order) => order.fulfillmentMethod === "DELIVERY");
  return {
    pickupVolumeMl: pickupOrders.reduce((total, order) => total + order.volumeMl, 0),
    pickupCount: pickupOrders.length,
    deliveryVolumeMl: deliveryOrders.reduce((total, order) => total + order.volumeMl, 0),
    deliveryCount: deliveryOrders.length,
    totalRevenueCents: dateOrders.totalRevenueCents === null ? null : orders.reduce((total, order) => total + (order.priceCents ?? 0), 0),
    orders,
  };
}
