import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";

export type AvailabilityBatchPlanFailure = {
  message: string;
  clearPreview: boolean;
  refreshAvailability: boolean;
};

export type AvailabilityBatchPlanSubmitResult =
  | { ok: true }
  | { ok: false; failure: AvailabilityBatchPlanFailure };

const batchPlanEndpoint = "/api/admin/availability/plan/batch";

export function getScopedAvailabilityPlanSeasonId(
  productId: string,
  season?: { seasonId?: string; productId?: string },
): string | undefined {
  return season?.seasonId && season.productId === productId ? season.seasonId : undefined;
}

export function getAvailabilityPlanBatchLimitError(input: {
  productCount: number;
  dateCount: number;
}): string | null {
  if (input.dateCount > AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) {
    return `A plan can include at most ${AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} dates. Shorten the selected range.`;
  }
  if (input.productCount > AVAILABILITY_PLAN_LIMITS.maxPlans) {
    return `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxPlans} products. Choose one product and plan it separately.`;
  }
  if (input.productCount * input.dateCount > AVAILABILITY_PLAN_LIMITS.maxBatchRows) {
    return `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxBatchRows} planned rows. Shorten the date range or select fewer products.`;
  }
  return null;
}

function uncertainFailure(): AvailabilityBatchPlanFailure {
  return {
    message: "The batch outcome could not be confirmed, so availability is being refreshed. Review the current state before retrying.",
    clearPreview: true,
    refreshAvailability: true,
  };
}

function responseFailure(response: Response, body: unknown): AvailabilityBatchPlanFailure {
  if (response.status >= 500) return uncertainFailure();
  const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : "";
  const reason = body && typeof body === "object" && "message" in body && typeof body.message === "string" && body.message
    ? body.message
    : "Batch capacity planning failed";
  if (code === "STALE_VERSION") {
    return {
      message: `${reason}. Nothing was applied; preview the plan again before retrying.`,
      clearPreview: true,
      refreshAvailability: false,
    };
  }
  return {
    message: `${reason}. Nothing was applied.`,
    clearPreview: false,
    refreshAvailability: false,
  };
}

export async function loadAvailabilityPlanPreviews<T>(options: {
  productIds: string[];
  previewBody: (productId: string) => Record<string, unknown>;
  dateCount?: number;
  isCurrent: () => boolean;
  fetchImpl?: typeof fetch;
}): Promise<T[] | null> {
  const inferredDateCount = options.dateCount ?? (options.productIds.length > 0
    ? (() => {
        const dates = options.previewBody(options.productIds[0]).dates;
        return Array.isArray(dates) ? dates.length : 0;
      })()
    : 0);
  const limitError = getAvailabilityPlanBatchLimitError({
    productCount: options.productIds.length,
    dateCount: inferredDateCount,
  });
  if (limitError) throw new Error(limitError);

  const fetchImpl = options.fetchImpl ?? fetch;
  const previews: T[] = [];
  for (const productId of options.productIds) {
    let response: Response;
    try {
      response = await fetchImpl("/api/admin/availability/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...options.previewBody(productId), preview: true }),
      });
    } catch (error) {
      if (!options.isCurrent()) return null;
      throw error;
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      if (!options.isCurrent()) return null;
      // A failed preview with a non-JSON body (proxy or platform error page) gets the plain message below.
      if (response.ok) throw error;
    }
    if (!options.isCurrent()) return null;
    if (!response.ok) {
      const message = body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Capacity preview failed";
      throw new Error(message);
    }
    previews.push((body as { data: T }).data);
  }
  return options.isCurrent() ? previews : null;
}

export async function submitAvailabilityPlanBatch(
  plans: unknown[],
  fetchImpl: typeof fetch = fetch,
): Promise<AvailabilityBatchPlanSubmitResult> {
  let response: Response;
  try {
    response = await fetchImpl(batchPlanEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plans }),
    });
  } catch {
    return { ok: false, failure: uncertainFailure() };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    return { ok: false, failure: uncertainFailure() };
  }

  if (!response.ok) return { ok: false, failure: responseFailure(response, body) };
  return { ok: true };
}
