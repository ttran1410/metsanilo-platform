import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";

export type BatchPlanDatePreset = "ALL" | "WEEKDAYS" | "WEEKENDS";

export type BatchPlanDateSelection = {
  dates: string[];
  exceedsLimit: boolean;
};

function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function buildBatchPlanDates(input: {
  startDate: string;
  endDate: string;
  preset: BatchPlanDatePreset;
}): BatchPlanDateSelection {
  if (!input.startDate || !input.endDate || input.startDate > input.endDate) {
    return { dates: [], exceedsLimit: false };
  }

  const dates: string[] = [];
  for (let cursor = input.startDate; cursor <= input.endDate; cursor = addDays(cursor, 1)) {
    const day = new Date(`${cursor}T12:00:00Z`).getUTCDay();
    let include = false;
    if (input.preset === "ALL") include = true;
    else if (input.preset === "WEEKDAYS") include = day >= 1 && day <= 5;
    else if (input.preset === "WEEKENDS") include = day === 0 || day === 6;

    if (!include) continue;
    if (dates.length >= AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) {
      return { dates: [], exceedsLimit: true };
    }
    dates.push(cursor);
  }
  return { dates, exceedsLimit: false };
}
