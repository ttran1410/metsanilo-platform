import { z } from "zod";
import { DomainError, fromZodError } from "@/domain/errors";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { getReport, getReportView, reportCsv, type ReportKey } from "@/domain/reports";
import { shopToday } from "@/domain/shop-time";
import { getVisitsReport, visitsCsv } from "@/domain/visits-report";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { hasUserPermission } from "@/domain/access";
import { failure, success } from "../../../response";
import { executeAdmin } from "../../module";

export const runtime = "nodejs";

const permissions = {
  sales: "reports.sales.read",
  capacity: "reports.capacity.read",
  payments: "reports.payments.read",
  customers: "reports.customers.read",
  visits: "reports.sales.read",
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

function parseReportQuery(request: Request) {
  const parsed = reportQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid report query");
  return parsed.data;
}

export async function GET(request: Request, context: { params: Promise<{ report: string }> }) {
  try {
    const { report: rawReport } = await context.params;
    if (!(rawReport in permissions)) throw new DomainError("NOT_FOUND", "Report not found", 404);
    const report = rawReport as ReportKey | "visits";
    const result = await executeAdmin(request, {
      permission: permissions[report],
      parse: async () => parseReportQuery(request),
      run: async ({ from: askedFrom, to: askedTo, groupBy = "day", format, ...filters }, { database, context }) => {
        // Missing dates are today by the shop's clock. A season replaces them.
        const today = askedFrom && askedTo ? "" : await shopToday(database, context.shop.shopId);
        const [start, end] = [askedFrom ?? today, askedTo ?? today];
        if (start > end) throw new DomainError("VALIDATION_ERROR", "Report start date cannot be after end date", 422, { to: "Must be on or after the start date" });
        const reportFilters = { from: start, to: end, groupBy, ...filters };
        if (format === "csv") {
          const { meta, csv } = report === "visits" ? await visitsCsv(database, reportFilters) : await getReport(database, reportFilters).then((data) => ({ meta: data.meta, csv: reportCsv(data, report) }));
          const { from, to, season } = meta;
          return new Response(csv, {
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="metsanilo-${report}-${season ? "season-" : ""}${from}-${to}.csv"`,
            },
          });
        }
        if (report === "visits") return getVisitsReport(database, reportFilters);
        const customerNames = report === "customers" && await hasUserPermission(database, context.actor, "customers.read");
        return getReportView(database, report, reportFilters, { customerNames });
      },
    });
    if (result instanceof Response) return result;
    const response = success(result, request);
    // It can carry customers' names.
    response.headers.set("Cache-Control", "no-store, max-age=0");
    return response;
  } catch (error) {
    return failure(error, request);
  }
}
