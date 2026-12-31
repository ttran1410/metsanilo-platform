import { assignConversation, closeConversation, reopenConversation, snoozeConversation } from "@/domain/inbox/conversations";
import { deleteConversation } from "@/domain/inbox/retention";
import { getConversation } from "@/domain/inbox/views";
import { executeAdminRoute, parseJson } from "../../../module";
import { changeSchema, deleteSchema, inboxContext, parseWith } from "../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async () => (await params).id,
    run: async (id, { database, context }) => {
      const { context: inbox, rights } = await inboxContext(database, context);
      return getConversation(database, inbox, id, rights);
    },
  });
}

/** One change at a time: `assign`, `snooze` until a time, `close` or `reopen`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changeSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if (change.action === "assign") return assignConversation(database, context, id, change);
      if (change.action === "snooze") return snoozeConversation(database, context, id, change);
      if (change.action === "close") return closeConversation(database, context, id, change);
      return reopenConversation(database, context, id, change);
    },
  });
}

/** Deletes the conversation for good, with the reason the person wrote. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(deleteSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => {
      await deleteConversation(database, { actor, shop: { id: shop.shopId } }, id, input);
      return null;
    },
  });
}
