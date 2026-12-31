import { hasUserPermission } from "@/domain/access";
import { changeWaitingPlace, deleteWaitingPlace, getWaitingPlace } from "@/domain/waiting-list";
import { executeAdminRoute, parseJson } from "../../module";
import { changeCommand, deleteCommand, parseWith } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => getWaitingPlace(database, { actor, shop: { id: shop.shopId } }, id, await hasUserPermission(database, actor, "customers.read")),
  });
}

/** One step at a time: asked, no answer, keep waiting, archive or put back. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.write",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changeCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => changeWaitingPlace(database, { actor, shop: { id: shop.shopId } }, id, change),
  });
}

/** "Delete now", only for a place in the Archive, with a reason for the audit log. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "waiting_list.write",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(deleteCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => deleteWaitingPlace(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
