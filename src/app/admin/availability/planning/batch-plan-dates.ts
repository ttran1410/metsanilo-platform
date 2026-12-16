import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";

export type BatchPlanDatePreset = "ALL" | "WEEKDAYS" | "WEEKENDS";

export type BatchPlanDateSelection = {
  dates: string[];
  exceedsLimit: boolean;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function isSupportedDate(value: string) {
  if (!datePattern.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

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
  if (
    !isSupportedDate(input.startDate)
    || !isSupportedDate(input.endDate)
    || input.startDate > input.endDate
  ) {
    return { dates: [], exceedsLimit: false };
  }

  const dates: string[] = [];
  let cursor = input.startDate;
  while (cursor <= input.endDate) {
    const day = new Date(`${cursor}T12:00:00Z`).getUTCDay();
    let include = false;
    if (input.preset === "ALL") include = true;
    else if (input.preset === "WEEKDAYS") include = day >= 1 && day <= 5;
    else if (input.preset === "WEEKENDS") include = day === 0 || day === 6;

    if (include) {
      if (dates.length >= AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) {
        return { dates: [], exceedsLimit: true };
      }
      dates.push(cursor);
    }

    if (cursor === input.endDate) break;
    cursor = addDays(cursor, 1);
  }
  return { dates, exceedsLimit: false };
}
