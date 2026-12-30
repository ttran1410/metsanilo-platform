export const AVAILABILITY_PLAN_LIMITS = {
  /** Each product costs 7 or 8 database calls in one transaction, or 12 with its new harvest (#1247). Turso ends one after 5 seconds (#842). */
  maxPlans: 20,
  maxDatesPerPlan: 366,
  maxBatchRows: 1000,
} as const;
