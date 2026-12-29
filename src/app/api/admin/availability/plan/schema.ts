import { z } from "zod";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { isSupportedCalendarDate } from "@/lib/calendar-date";

const calendarDateSchema = z.string().refine(isSupportedCalendarDate, "Must be a valid calendar date");

const availabilityPlanExpectationSchema = z.object({
  date: calendarDateSchema,
  availabilityId: z.string().min(1).nullable(),
  version: z.number().int().positive().nullable(),
  assignmentId: z.string().min(1).nullable().optional(),
  assignmentVersion: z.number().int().positive().nullable().optional(),
  seasonVersion: z.number().int().positive().nullable().optional(),
});

const availabilityPlanFields = {
  productId: z.string().min(1),
  seasonId: z.string().min(1).optional(),
  sharedSeasonId: z.string().min(1).optional(),
  frequency: z.enum(["DAY", "WEEK", "CUSTOM"]),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  dates: z.array(calendarDateSchema).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan).optional(),
  capacityMl: z.number().int().nonnegative(),
  capacityOverrides: z.array(z.strictObject({
    date: calendarDateSchema,
    capacityMl: z.number().int().nonnegative(),
  })).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan).optional(),
  manualSoldOut: z.boolean().optional(),
  soldOutReason: z.string().max(500).optional(),
};

function rejectReasonWithoutExplicitSoldOut(input: { soldOutReason?: string; manualSoldOut?: boolean }) {
  return input.soldOutReason === undefined || input.manualSoldOut === true;
}

function hasValidPlanDateRange(input: { frequency: "DAY" | "WEEK" | "CUSTOM"; startDate: string; endDate: string; dates?: string[] }) {
  return input.startDate <= input.endDate && (
    input.frequency !== "CUSTOM"
    || Boolean(input.dates?.length && input.dates.every((date) => date >= input.startDate && date <= input.endDate))
  );
}

export const availabilityPlanCommandSchema = z.object({
  ...availabilityPlanFields,
  preview: z.boolean().default(false),
  expectedRows: z.array(availabilityPlanExpectationSchema).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan).default([]),
}).refine(rejectReasonWithoutExplicitSoldOut, {
  message: "A sold-out reason requires an explicit sold-out command",
  path: ["soldOutReason"],
}).refine(hasValidPlanDateRange, {
  message: "Planning dates must be ordered and custom dates must be inside the planning window",
  path: ["dates"],
}).refine((input) => input.preview || input.expectedRows.length > 0, {
  message: "Applying a plan requires the reviewed row snapshot",
  path: ["expectedRows"],
});

const reviewedAvailabilityPlanSchema = z.object({
  ...availabilityPlanFields,
  expectedRows: z.array(availabilityPlanExpectationSchema).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan),
}).refine(rejectReasonWithoutExplicitSoldOut, {
  message: "A sold-out reason requires an explicit sold-out command",
  path: ["soldOutReason"],
}).refine(hasValidPlanDateRange, {
  message: "Planning dates must be ordered and custom dates must be inside the planning window",
  path: ["dates"],
}).refine((input) => input.expectedRows.length > 0, {
  message: "Applying a plan requires the reviewed row snapshot",
  path: ["expectedRows"],
});

export const availabilityPlanBatchCommandSchema = z.object({
  plans: z.array(reviewedAvailabilityPlanSchema).min(1).max(AVAILABILITY_PLAN_LIMITS.maxPlans),
}).refine((input) => input.plans.reduce((sum, plan) => sum + plan.expectedRows.length, 0) <= AVAILABILITY_PLAN_LIMITS.maxBatchRows, {
  message: `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxBatchRows} reviewed rows`,
  path: ["plans"],
}).refine((input) => new Set(input.plans.map((plan) => plan.productId)).size === input.plans.length, {
  message: "Each product can appear at most once in an availability plan batch",
  path: ["plans"],
});
