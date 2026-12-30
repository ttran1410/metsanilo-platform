import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import type { AvailabilityUpdateCommand, previewAvailabilityPlan } from "@/domain/availability";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

const send = <Answer>(path: string, method: "PUT" | "POST", body: unknown) => adminRequest<Answer>(`/api/admin/availability/${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const updateDay = (id: string, command: AvailabilityUpdateCommand) => send<{ version: number }>(id, "PUT", command);

/** One berry's part of a plan. */
export type PlanRequest = { productId: string; frequency: "CUSTOM"; startDate: string; endDate: string; dates: string[]; capacityMl: number; capacityOverrides?: Array<{ date: string; capacityMl: number }> };
export type PlanPreview = Awaited<ReturnType<typeof previewAvailabilityPlan>>;

export function planRequest(productId: string, dates: string[], capacityMl: number, capacityOverrides: PlanRequest["capacityOverrides"] = []): PlanRequest {
  return { productId, frequency: "CUSTOM", startDate: dates[0], endDate: dates[dates.length - 1], dates, capacityMl, ...(capacityOverrides.length > 0 && { capacityOverrides }) };
}

export async function previewPlan(plan: PlanRequest) {
  const preview = await send<PlanPreview | undefined>("plan", "POST", { ...plan, preview: true });
  if (!preview) throw new Error("The preview had no content");
  return preview;
}

/** Saves all plans or none. Each row carries what was reviewed, so a change since then refuses the whole plan. */
export async function applyPlans(plans: PlanRequest[], reviewed: PlanPreview[]) {
  const saved = await send<unknown>("plan/batch", "POST", {
    plans: plans.map((plan, index) => ({ ...plan, expectedRows: reviewed[index].entries.map(({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion }) => ({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion })) })),
  });
  if (!saved) throw new Error("The answer had no content");
}

/** `stale`: somebody changed it since it was loaded. `unknown`: no usable answer came, so it may have been saved. */
export function outcomeOf(error: unknown): "stale" | "unknown" | "refused" {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return "unknown";
  return error.code === "STALE_VERSION" ? "stale" : "refused";
}

export function planLimitError(berries: number, days: number) {
  const { maxDatesPerPlan, maxPlans, maxBatchRows } = AVAILABILITY_PLAN_LIMITS;
  if (days > maxDatesPerPlan) return `A plan can have at most ${maxDatesPerPlan} days. Choose a shorter time.`;
  if (berries > maxPlans) return `A plan can have at most ${maxPlans} berries. Plan the others after this.`;
  return berries * days > maxBatchRows ? `${berries} berries for ${days} days is too much for one plan. Choose fewer berries or a shorter time.` : null;
}
