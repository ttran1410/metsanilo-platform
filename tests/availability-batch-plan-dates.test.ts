import { describe, expect, it } from "vitest";
import { buildBatchPlanDates } from "@/app/admin/availability/planning/batch-plan-dates";

describe("availability batch plan date generation", () => {
  it("allows exactly the per-plan limit and rejects one additional date", () => {
    const atLimit = buildBatchPlanDates({ startDate: "2099-01-01", endDate: "2100-01-01", preset: "ALL" });
    expect(atLimit).toMatchObject({ exceedsLimit: false });
    expect(atLimit.dates).toHaveLength(366);

    expect(buildBatchPlanDates({ startDate: "2099-01-01", endDate: "2100-01-02", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: true,
    });
  });

  it("stops huge ranges before building the full date list", () => {
    expect(buildBatchPlanDates({ startDate: "2000-01-01", endDate: "9999-12-31", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: true,
    });
    expect(buildBatchPlanDates({ startDate: "2000-01-01", endDate: "9999-12-31", preset: "WEEKDAYS" })).toEqual({
      dates: [],
      exceedsLimit: true,
    });
    expect(buildBatchPlanDates({ startDate: "2000-01-01", endDate: "9999-12-31", preset: "WEEKENDS" })).toEqual({
      dates: [],
      exceedsLimit: true,
    });
  });

  it("keeps small ranges and invalid ranges bounded", () => {
    expect(buildBatchPlanDates({ startDate: "2099-08-13", endDate: "2099-08-14", preset: "ALL" })).toEqual({
      dates: ["2099-08-13", "2099-08-14"],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "2099-08-15", endDate: "2099-08-14", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "", endDate: "2099-08-14", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: false,
    });
  });
});
