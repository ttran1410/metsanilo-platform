import { describe, expect, it } from "vitest";
import { storefrontSaleWindow } from "@/domain/availability-resolver";

// #784: which harvest the homepage label follows once shared seasons are enforced.
type Status = "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED";
const parents = new Map<string, { id: string; status: Status; archivedAt: string | null }>((["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] as const).map((status) => [status, { id: status, status, archivedAt: null }]));
parents.set("ARCHIVED", { id: "ARCHIVED", status: "ACTIVE", archivedAt: "2027-01-01" });
const harvest = (startDate: string, endDate: string, status: Status = "ACTIVE", parent: string | null = "ACTIVE", archivedAt: string | null = null) => ({ id: startDate, productId: "berry", startDate, endDate, status, sharedSeasonId: parent, archivedAt });
const lastYear = harvest("2026-07-01", "2026-08-31", "COMPLETED", "COMPLETED");
const ENDED = { startDate: "2026-07-01", endDate: "2026-08-31", ended: true };
const summer = ["2027-07-01", "2027-07-31"] as const;
const open = { startDate: summer[0], endDate: summer[1], ended: false };
const TODAY = "2027-07-15";

describe("storefront sale window", () => {
  it.each([
    ["paused harvest", harvest(...summer, "PAUSED")],
    ["paused season", harvest(...summer, "ACTIVE", "PAUSED")],
    ["both paused", harvest(...summer, "PAUSED", "PAUSED")],
    ["current harvest not activated", harvest(...summer, "UPCOMING")],
    ["next harvest not activated", harvest("2027-08-01", "2027-08-31", "UPCOMING")],
    ["next season not activated", harvest("2027-08-01", "2027-08-31", "ACTIVE", "UPCOMING")],
  ])("tells neither an end nor a start for a %s, with or without an earlier harvest", (_, waiting) => {
    expect(storefrontSaleWindow([waiting], parents, TODAY)).toBeNull();
    expect(storefrontSaleWindow([lastYear, waiting], parents, TODAY)).toBeNull();
  });

  it("does not announce a later harvest while the current one is paused", () => {
    expect(storefrontSaleWindow([harvest(...summer, "PAUSED"), harvest("2027-09-01", "2027-09-30")], parents, TODAY)).toBeNull();
  });

  it("follows an ACTIVE harvest from before its first day through its last", () => {
    for (const today of ["2027-06-30", "2027-07-01", "2027-07-31"]) expect(storefrontSaleWindow([lastYear, harvest(...summer)], parents, today)).toEqual(open);
    expect(storefrontSaleWindow([lastYear, harvest(...summer)], parents, "2027-08-01")).toEqual({ ...open, ended: true });
  });

  it("shows the next ACTIVE harvest between two harvests of a year", () => {
    expect(storefrontSaleWindow([harvest("2027-06-01", "2027-06-30"), harvest("2027-08-01", "2027-08-31")], parents, TODAY)).toEqual({ startDate: "2027-08-01", endDate: "2027-08-31", ended: false });
  });

  it("ends when every harvest ended, was completed early or was archived", () => {
    expect(storefrontSaleWindow([lastYear], parents, TODAY)).toEqual(ENDED);
    for (const closed of [harvest(...summer, "COMPLETED"), harvest(...summer, "ACTIVE", "COMPLETED"), harvest(...summer, "ACTIVE", "ARCHIVED"), harvest(...summer, "PAUSED", "ACTIVE", "2027-07-10")]) {
      expect(storefrontSaleWindow([lastYear, closed], parents, TODAY)).toEqual({ ...open, ended: true });
    }
  });

  it("ignores a current harvest outside any season, which cannot sell", () => {
    expect(storefrontSaleWindow([lastYear, harvest(...summer, "ACTIVE", null)], parents, TODAY)).toEqual(ENDED);
    expect(storefrontSaleWindow([harvest(...summer, "ACTIVE", null)], parents, TODAY)).toBeNull();
  });

  it("says nothing about a product without a harvest, or with only an archived plan", () => {
    expect(storefrontSaleWindow([], parents, TODAY)).toBeNull();
    expect(storefrontSaleWindow([harvest("2027-08-01", "2027-08-31", "UPCOMING", "ARCHIVED")], parents, TODAY)).toBeNull();
  });
});
