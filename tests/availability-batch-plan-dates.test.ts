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

  it("includes 9999-12-31 without advancing past the supported date range", () => {
    expect(buildBatchPlanDates({ startDate: "9999-12-31", endDate: "9999-12-31", preset: "ALL" })).toEqual({
      dates: ["9999-12-31"],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "9999-12-30", endDate: "9999-12-31", preset: "ALL" })).toEqual({
      dates: ["9999-12-30", "9999-12-31"],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "9999-12-01", endDate: "9999-12-31", preset: "WEEKDAYS" })).toEqual({
      dates: [
        "9999-12-01", "9999-12-02", "9999-12-03", "9999-12-06", "9999-12-07", "9999-12-08",
        "9999-12-09", "9999-12-10", "9999-12-13", "9999-12-14", "9999-12-15", "9999-12-16",
        "9999-12-17", "9999-12-20", "9999-12-21", "9999-12-22", "9999-12-23", "9999-12-24",
        "9999-12-27", "9999-12-28", "9999-12-29", "9999-12-30", "9999-12-31",
      ],
      exceedsLimit: false,
    });
  });

  it("rejects malformed and nonexistent dates", () => {
    expect(buildBatchPlanDates({ startDate: "2026-02-30", endDate: "2026-03-01", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "2026-02-01", endDate: "2026-13-01", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: false,
    });
    expect(buildBatchPlanDates({ startDate: "10000-01-01", endDate: "10000-01-02", preset: "ALL" })).toEqual({
      dates: [],
      exceedsLimit: false,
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
