import { changeAnswer, deleteAnswer, getAnswer } from "@/domain/chat/staff-answers";
import { executeAdminRoute, parseJson } from "../../../module";
import { changeCommand, deleteCommand, parseWith, readKey } from "../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ key: string }> };

/** One answer, as customers read it now in both languages. */
export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async () => readKey((await params).key),
    run: async (key, { database, context: { actor, shop } }) => getAnswer(database, { actor, shop: { id: shop.shopId } }, key),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ key: readKey((await params).key), change: parseWith(changeCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ key, change }, { database, context: { actor, shop } }) => changeAnswer(database, { actor, shop: { id: shop.shopId } }, key, change),
  });
}

/** Only the shop's own answers can be deleted. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ key: readKey((await params).key), ...parseWith(deleteCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ key, expectedVersion }, { database, context: { actor, shop } }) => {
      await deleteAnswer(database, { actor, shop: { id: shop.shopId } }, key, expectedVersion);
      return {};
    },
  });
}
