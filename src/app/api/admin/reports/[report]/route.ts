import { z } from "zod";
import { DomainError, fromZodError } from "@/domain/errors";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { getReport, getReportView, reportCsv, type ReportKey } from "@/domain/reports";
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
  sharedSeasonId: optional(z.string().max(120)),
  productId: optional(z.string().max(120)),
  method: optional(z.enum(["PICKUP", "DELIVERY"])),
  source: optional(z.string().max(40).regex(/^[A-Z0-9_]+$/, "Must be an order source key")),
  outcome: optional(z.enum(ORDER_STATUSES)),
  groupBy: optional(z.enum(["day", "week", "month"])),
  format: optional(z.enum(["csv"])),
});

/** Missing dates default to today in the shop's business timezone; supplied values must be valid. A season replaces them. */
function parseReportQuery(request: Request) {
  const parsed = reportQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid report query");
  const today = todayInTimezone(env().SHOP_TIMEZONE);
  const { from = today, to = today, groupBy = "day", format, ...filters } = parsed.data;
  if (from > to) throw new DomainError("VALIDATION_ERROR", "Report start date cannot be after end date", 422, { to: "Must be on or after the start date" });
  return { filters: { from, to, groupBy, ...filters }, format };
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
        if (format === "csv") {
          const data = await getReport(database, reportFilters);
          const { from, to, season } = data.meta;
          return new Response(reportCsv(data, report), {
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="metsanilo-${report}-${season ? "season-" : ""}${from}-${to}.csv"`,
            },
          });
        }
        return getReportView(database, report, reportFilters);
      },
    });
    if (result instanceof Response) return result;
    return success(result, request);
  } catch (error) {
    return failure(error, request);
  }
}
