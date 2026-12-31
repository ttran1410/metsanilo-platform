import { blockContact, unblockContact } from "@/domain/inbox/contacts";
import { executeAdminRoute, parseJson } from "../../../../module";
import { blockSchema, parseWith } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** No more messages from this visitor. `expectedVersion` is the contact's, from the conversation's `contact.version`. */
export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(blockSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => blockContact(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(blockSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => unblockContact(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
