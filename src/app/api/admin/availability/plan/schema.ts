import { z } from "zod";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";

const availabilityPlanExpectationSchema = z.object({
  date: z.string(),
  availabilityId: z.string().min(1).nullable(),
  version: z.number().int().positive().nullable(),
});

const availabilityPlanFields = {
  productId: z.string().min(1),
  seasonId: z.string().min(1).optional(),
  frequency: z.enum(["DAY", "WEEK", "MONTH", "CUSTOM"]),
  startDate: z.string(),
  endDate: z.string(),
  dates: z.array(z.string()).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan).optional(),
  capacityMl: z.number().int().nonnegative(),
  manualSoldOut: z.boolean().optional(),
  soldOutReason: z.string().max(500).optional(),
};

function rejectReasonWithoutExplicitSoldOut(input: { soldOutReason?: string; manualSoldOut?: boolean }) {
  return input.soldOutReason === undefined || input.manualSoldOut === true;
}

export const availabilityPlanCommandSchema = z.object({
  ...availabilityPlanFields,
  preview: z.boolean().default(false),
  expectedRows: z.array(availabilityPlanExpectationSchema).max(AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan).default([]),
}).refine(rejectReasonWithoutExplicitSoldOut, {
  message: "A sold-out reason requires an explicit sold-out command",
  path: ["soldOutReason"],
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
