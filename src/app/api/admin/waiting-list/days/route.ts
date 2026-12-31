import { waitingDays } from "@/domain/waiting-list";
import { executeAdminRoute } from "../../module";
import { daysQuery, parseWith } from "../schema";

export const runtime = "nodejs";

/** Who waits for each berry and day in a range, for Availability and the toast after litres came free (#1197). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => parseWith(daysQuery, Object.fromEntries(new URL(request.url).searchParams)),
    run: async (range, { database, context: { actor, shop } }) => waitingDays(database, { actor, shop: { id: shop.shopId } }, range),
  });
}
