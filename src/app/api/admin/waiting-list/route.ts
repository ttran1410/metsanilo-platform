import { hasUserPermission } from "@/domain/access";
import { cleanUpOnce } from "@/domain/data-cleanup";
import { addToWaitingList, listWaitingList } from "@/domain/waiting-list";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute, parseJson } from "../module";
import { addCommand, filterSchema, parseWith } from "./schema";

export const runtime = "nodejs";

/** Opening the list also deletes places whose 7 days in the Archive are over, because nothing runs on a schedule (ADR-0025). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => ({ query: parseAdminListQuery(request), filters: parseWith(filterSchema, Object.fromEntries(new URL(request.url).searchParams)) }),
    run: async ({ query, filters }, { database, context: { actor, shop } }) => {
      // The list hides those places already, so a cleanup that fails never stops it. Only the type: the text can hold data.
      const cleanup = cleanUpOnce(database, "WAITING_LIST").catch((error) => console.error("Cleanup failed", { start: "WAITING_LIST", errorType: error instanceof Error ? error.name : typeof error }));
      const [list] = await Promise.all([listWaitingList(database, { actor, shop: { id: shop.shopId } }, query, { ...filters, canReadCustomers: await hasUserPermission(database, actor, "customers.read") }), cleanup]);
      return list;
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "waiting_list.write",
    status: 201,
    parse: async (incoming) => parseWith(addCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => addToWaitingList(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
