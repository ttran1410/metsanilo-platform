import { listSeasonOptions } from "@/domain/season-reporting";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** Season choices for the Orders filter; order readers may lack the catalog access `/api/admin/seasons` needs. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.read",
    run: async (_input, { database }) => ({ seasons: await listSeasonOptions(database) }),
  });
}
