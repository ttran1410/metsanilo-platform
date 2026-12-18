import { listReportProductOptions } from "@/domain/reports";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** Filter choices for the Reports workspace, readable with any report permission. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read"],
    run: async (_input, { database }) => ({ products: await listReportProductOptions(database) }),
  });
}
