import { describe, expect, it } from "vitest";
import { classifyPlanningAssignment, classifySaleAssignment, type AssignmentWindow, type ParentSeason } from "@/domain/availability-resolver";

// #481: which harvest window a new sale or a capacity plan may use once shared seasons are enforced.
type Status = AssignmentWindow["status"];
const window = (id: string, startDate: string, endDate: string, overrides: Partial<AssignmentWindow> = {}): AssignmentWindow =>
  ({ id, productId: "blueberry", sharedSeasonId: "season-a", startDate, endDate, status: "ACTIVE", archivedAt: null, ...overrides });
const parents = (...rows: ParentSeason[]) => new Map(rows.map((row) => [row.id, row]));
const activeParent: ParentSeason = { id: "season-a", status: "ACTIVE", archivedAt: null };
const sale = (assignments: AssignmentWindow[], businessDate: string, parentMap = parents(activeParent), staffOverride = false) => {
  const result = classifySaleAssignment(assignments, parentMap, { productId: "blueberry", businessDate, staffOverride });
  return "block" in result ? result.block : result.assignment.id;
};

describe("new sale eligibility", () => {
  const statuses: Status[] = ["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"];
  it.each(statuses.flatMap((child) => statuses.map((parent) => [child, parent] as const)))("window %s in season %s", (child, parent) => {
    const expected = child !== "ACTIVE" ? "ASSIGNMENT_NOT_ACTIVE" : parent !== "ACTIVE" ? "SEASON_NOT_ACTIVE" : "july";
    expect(sale([window("july", "2027-07-01", "2027-07-31", { status: child })], "2027-07-15", parents({ ...activeParent, status: parent }))).toBe(expected);
  });

  it("includes both inclusive endpoints and nothing outside them, including a leap day", () => {
    const leap = [window("feb", "2028-02-01", "2028-02-29")];
    expect(["2028-01-31", "2028-02-01", "2028-02-29", "2028-03-01"].map((date) => sale(leap, date))).toEqual(["NO_ASSIGNMENT", "feb", "feb", "NO_ASSIGNMENT"]);
  });

  it("sells both of two separated windows and nothing in the gap between them", () => {
    const windows = [window("july", "2027-07-01", "2027-07-31"), window("september", "2027-09-01", "2027-09-30")];
    expect(["2027-07-31", "2027-08-15", "2027-09-01"].map((date) => sale(windows, date))).toEqual(["july", "NO_ASSIGNMENT", "september"]);
  });

  it("accepts a far-future date as an advance sale when both levels are active", () => {
    expect(sale([window("next-year", "2099-07-01", "2099-07-31")], "2099-07-20")).toBe("next-year");
  });

  it("fails closed on ambiguous imports, a missing season and archived records", () => {
    const overlapping = [window("import-a", "2027-07-01", "2027-07-31"), window("import-b", "2027-07-15", "2027-08-15")];
    expect(sale(overlapping, "2027-07-20")).toBe("AMBIGUOUS_ASSIGNMENT");
    expect(sale(overlapping, "2027-07-10")).toBe("import-a");
    expect(sale([window("legacy", "2027-07-01", "2027-07-31", { sharedSeasonId: null })], "2027-07-15")).toBe("MISSING_PARENT");
    expect(sale([window("orphan", "2027-07-01", "2027-07-31", { sharedSeasonId: "deleted" })], "2027-07-15")).toBe("MISSING_PARENT");
    expect(sale([window("archived", "2027-07-01", "2027-07-31", { archivedAt: "2027-09-01T00:00:00.000Z" })], "2027-07-15")).toBe("ARCHIVED");
    expect(sale([window("july", "2027-07-01", "2027-07-31")], "2027-07-15", parents({ ...activeParent, archivedAt: "2027-09-01T00:00:00.000Z" }))).toBe("ARCHIVED");
  });

  it("lets staff overrides sell UPCOMING and PAUSED but never COMPLETED windows or seasons", () => {
    const at = (child: Status, parent: Status) => sale([window("july", "2027-07-01", "2027-07-31", { status: child })], "2027-07-15", parents({ ...activeParent, status: parent }), true);
    expect([at("UPCOMING", "PAUSED"), at("PAUSED", "UPCOMING"), at("COMPLETED", "ACTIVE"), at("ACTIVE", "COMPLETED")])
      .toEqual(["july", "july", "ASSIGNMENT_NOT_ACTIVE", "SEASON_NOT_ACTIVE"]);
  });

  it("ignores other products and lets staff overrides skip only the ACTIVE requirement", () => {
    const windows = [window("raspberry", "2027-07-01", "2027-07-31", { productId: "raspberry" }), window("paused", "2027-07-01", "2027-07-31", { status: "PAUSED" })];
    expect(sale(windows, "2027-07-15")).toBe("ASSIGNMENT_NOT_ACTIVE");
    expect(sale(windows, "2027-07-15", parents({ ...activeParent, status: "PAUSED" }), true)).toBe("paused");
    expect(sale([window("legacy", "2027-07-01", "2027-07-31", { sharedSeasonId: null })], "2027-07-15", parents(activeParent), true)).toBe("MISSING_PARENT");
    expect(sale([window("archived", "2027-07-01", "2027-07-31", { archivedAt: "2027-09-01T00:00:00.000Z" })], "2027-07-15", parents(activeParent), true)).toBe("ARCHIVED");
  });
});

describe("planning eligibility", () => {
  it("lets staff prepare UPCOMING and PAUSED windows but not completed, archived, parentless or out-of-window dates", () => {
    const july = window("july", "2027-07-01", "2027-07-31", { status: "UPCOMING" });
    expect(classifyPlanningAssignment(july, { ...activeParent, status: "UPCOMING" }, ["2027-07-01", "2027-07-31"])).toBeNull();
    expect(classifyPlanningAssignment({ ...july, status: "PAUSED" }, { ...activeParent, status: "PAUSED" }, ["2027-07-10"])).toBeNull();
    expect(classifyPlanningAssignment({ ...july, status: "COMPLETED" }, activeParent, ["2027-07-10"])).toBe("COMPLETED");
    expect(classifyPlanningAssignment(july, { ...activeParent, status: "COMPLETED" }, ["2027-07-10"])).toBe("COMPLETED");
    expect(classifyPlanningAssignment(july, { ...activeParent, archivedAt: "2027-09-01T00:00:00.000Z" }, ["2027-07-10"])).toBe("ARCHIVED");
    expect(classifyPlanningAssignment(july, undefined, ["2027-07-10"])).toBe("MISSING_PARENT");
    expect(classifyPlanningAssignment(july, { ...activeParent, id: "season-b" }, ["2027-07-10"])).toBe("MISSING_PARENT");
    expect(classifyPlanningAssignment(july, activeParent, ["2027-07-10", "2027-08-01"])).toBe("OUTSIDE_WINDOW");
  });
});
