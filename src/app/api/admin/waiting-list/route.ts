import { hasUserPermission } from "@/domain/access";
import { addToWaitingList, listWaitingList } from "@/domain/waiting-list";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute, parseJson } from "../module";
import { addCommand, filterSchema, parseWith } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => ({ query: parseAdminListQuery(request), filters: parseWith(filterSchema, Object.fromEntries(new URL(request.url).searchParams)) }),
    run: async ({ query, filters }, { database, context: { actor, shop } }) =>
      listWaitingList(database, { actor, shop: { id: shop.shopId } }, query, { ...filters, canReadCustomers: await hasUserPermission(database, actor, "customers.read") }),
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
