import { getAdminAvailabilityWorkspace } from "@/domain/admin-availability-actions";
import { hasUserPermission } from "@/domain/access";
import { DomainError } from "@/domain/errors";
import { isSupportedCalendarDateRange } from "@/lib/calendar-date";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

function parseAvailabilityQuery(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const requestedStartDate = searchParams.get("startDate");
  const requestedDays = searchParams.get("days");
  const days = requestedDays === null ? 7 : /^\d+$/.test(requestedDays) ? Number(requestedDays) : NaN;

  if (
    (requestedStartDate !== null && !isSupportedCalendarDateRange(requestedStartDate, days))
    || !Number.isSafeInteger(days)
    || days < 1
    || days > 60
  ) {
    throw new DomainError("VALIDATION_ERROR", "Availability date range is invalid", 422);
  }

  return {
    startDate: requestedStartDate ?? undefined,
    days,
    productId: searchParams.get("productId") ?? undefined,
    seasonId: searchParams.get("seasonId") ?? undefined,
    sharedSeasonId: searchParams.get("sharedSeasonId") ?? undefined,
  };
}

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "availability.read",
    parse: async (incoming) => parseAvailabilityQuery(incoming),
    run: async (query, { database, context }) => {
      const canReadOrders = await hasUserPermission(database, context.actor, "orders.read");
      return getAdminAvailabilityWorkspace(database, { actor: context.actor, shop: { id: context.shop.shopId } }, { ...query, canReadOrders });
    },
  });
}

