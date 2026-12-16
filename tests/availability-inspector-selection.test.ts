import { describe, expect, it } from "vitest";
import { filterInspectorOrdersForProduct, resolveInspectedAvailabilityRow } from "@/app/admin/availability/inspector-selection";
import type { DateOrdersEntry } from "@/app/admin/availability/dialogs/date-inspector-drawer";

const rows = [
  { availability: { id: "blueberries", businessDate: "2099-08-13", capacityMl: 10000, reservedMl: 0 } },
  { availability: { id: "raspberries", businessDate: "2099-08-13", capacityMl: 5000, reservedMl: 1000 } },
];

const dateOrders: DateOrdersEntry = {
  pickupVolumeMl: 3000,
  pickupCount: 2,
  deliveryVolumeMl: 2000,
  deliveryCount: 1,
  totalRevenueCents: 10000,
  orders: [
    { id: "mustikka-pickup", publicReference: "QA-1", customerName: "Test", mobile: "000", productId: "blueberries", productNameFi: "Mustikka", packageLabelFi: "1 L", volumeMl: 1000, priceCents: 2500, status: "CONFIRMED", fulfillmentMethod: "PICKUP" },
    { id: "mustikka-delivery", publicReference: "QA-2", customerName: "Test", mobile: "000", productId: "blueberries", productNameFi: "Mustikka", packageLabelFi: "2 L", volumeMl: 2000, priceCents: 5000, status: "CONFIRMED", fulfillmentMethod: "DELIVERY" },
    { id: "vadelma-pickup", publicReference: "QA-3", customerName: "Test", mobile: "000", productId: "raspberries", productNameFi: "Vadelma", packageLabelFi: "2 L", volumeMl: 2000, priceCents: 2500, status: "CONFIRMED", fulfillmentMethod: "PICKUP" },
  ],
};

describe("availability inspector selection", () => {
  it("uses the explicitly selected product row when multiple products share a date", () => {
    expect(resolveInspectedAvailabilityRow(rows, {
      businessDate: "2099-08-13",
      availabilityId: "raspberries",
    })).toBe(rows[1]);
  });

  it("does not substitute another product when an explicit row is unavailable", () => {
    expect(resolveInspectedAvailabilityRow(rows, {
      businessDate: "2099-08-13",
      availabilityId: "missing",
    })).toBeNull();
  });

  it("filters date-level orders and recomputes totals for the selected product", () => {
    expect(filterInspectorOrdersForProduct(dateOrders, "blueberries")).toEqual({
      pickupVolumeMl: 1000,
      pickupCount: 1,
      deliveryVolumeMl: 2000,
      deliveryCount: 1,
      totalRevenueCents: 7500,
      orders: [dateOrders.orders[0], dateOrders.orders[1]],
    });
  });
});
