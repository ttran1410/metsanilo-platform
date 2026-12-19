import type { DateOrdersEntry } from "./dialogs/date-inspector-drawer";

export type AvailabilityInspectorSelection = {
  businessDate: string;
  availabilityId?: string;
};

type AvailabilityRowLike = {
  availability: {
    id: string;
    businessDate: string;
    capacityMl: number;
    reservedMl: number;
  };
};

export function resolveInspectedAvailabilityRow<TRow extends AvailabilityRowLike>(
  rows: readonly TRow[],
  selection: AvailabilityInspectorSelection | null,
): TRow | null {
  if (!selection) return null;

  const dateRows = rows.filter((row) => row.availability.businessDate === selection.businessDate);
  if (selection.availabilityId) {
    return dateRows.find((row) => row.availability.id === selection.availabilityId) ?? null;
  }

  return dateRows.find((row) => row.availability.capacityMl > 0 || row.availability.reservedMl > 0) ?? dateRows[0] ?? null;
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
