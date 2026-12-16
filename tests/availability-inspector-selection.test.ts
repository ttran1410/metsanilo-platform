import { describe, expect, it } from "vitest";
import { resolveInspectedAvailabilityRow } from "@/app/admin/availability/inspector-selection";

const rows = [
  { availability: { id: "blueberries", businessDate: "2099-08-13", capacityMl: 10000, reservedMl: 0 } },
  { availability: { id: "raspberries", businessDate: "2099-08-13", capacityMl: 5000, reservedMl: 1000 } },
];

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
});
