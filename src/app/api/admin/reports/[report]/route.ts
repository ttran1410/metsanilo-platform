import { z } from "zod";
import { DomainError, fromZodError } from "@/domain/errors";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { getReport, reportCsv, type ReportKey } from "@/domain/reports";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { failure, success } from "../../../response";
import { executeAdmin } from "../../module";

export const runtime = "nodejs";

const permissions = {
  sales: "reports.sales.read",
  capacity: "reports.capacity.read",
  payments: "reports.payments.read",
  customers: "reports.customers.read",
} as const;

// An empty parameter means "not supplied": the workspace sends filters only when set, and "All" options are empty strings.
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === "" ? undefined : value), schema.optional());
const calendarDate = z.string().refine(isSupportedCalendarDate, "Must be a valid calendar date (YYYY-MM-DD)");

const reportQuerySchema = z.object({
  from: optional(calendarDate),
  to: optional(calendarDate),
  productId: optional(z.string().max(120)),
  method: optional(z.enum(["PICKUP", "DELIVERY"])),
  source: optional(z.string().max(40).regex(/^[A-Z0-9_]+$/, "Must be an order source key")),
  outcome: optional(z.enum(ORDER_STATUSES)),
  groupBy: optional(z.enum(["day", "week", "month"])),
  format: optional(z.enum(["csv"])),
});

/** Missing dates default to today in the shop's business timezone; supplied values must be valid. */
function parseReportQuery(request: Request) {
  const parsed = reportQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid report query");
  const today = todayInTimezone(env().SHOP_TIMEZONE);
  const { from = today, to = today, groupBy = "day", format, ...filters } = parsed.data;
  if (from > to) throw new DomainError("VALIDATION_ERROR", "Report start date cannot be after end date", 422, { to: "Must be on or after the start date" });
  return { filters: { from, to, groupBy, ...filters }, format };
}

function previousPeriod(from: string, to: string) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  end.setUTCDate(end.getUTCDate() - days);
  start.setUTCDate(start.getUTCDate() - days);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export async function GET(request: Request, context: { params: Promise<{ report: string }> }) {
  try {
    const { report: rawReport } = await context.params;
    if (!(rawReport in permissions)) throw new DomainError("NOT_FOUND", "Report not found", 404);
    const report = rawReport as ReportKey;
    const result = await executeAdmin(request, {
      permission: permissions[report],
      parse: async () => parseReportQuery(request),
      run: async ({ filters: reportFilters, format }, { database }) => {
        const { from, to } = reportFilters;
        const data = await getReport(database, reportFilters);
        const previous = previousPeriod(from, to);
        const previousData = await getReport(database, { ...reportFilters, ...previous });
        const comparison = {
          from: previous.from,
          to: previous.to,
          fulfilledSalesCents: previousData.sales.fulfilledSalesCents,
          fulfilledLitresMl: previousData.sales.fulfilledLitresMl,
          fulfilledOrders: previousData.sales.fulfilledOrders,
          capacityUtilizationPercent: previousData.capacity.utilizationPercent,
        };
        if (format === "csv") {
          return new Response(reportCsv(data, report), {
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="metsanilo-${report}-${from}-${to}.csv"`,
            },
          });
        }
        return { ...data, comparison };
      },
    });
    if (result instanceof Response) return result;
    return success(result, request);
  } catch (error) {
    return failure(error, request);
  }
}
