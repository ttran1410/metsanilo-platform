import { sendReply } from "@/domain/inbox/conversations";
import { listMessages } from "@/domain/inbox/views";
import { executeAdminRoute, parseJson } from "../../../../module";
import { messagesQuerySchema, parseWith, queryOf, replySchema } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Newest first, 50 at a time, before the message `before`. */
export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async () => ({ id: (await params).id, page: parseWith(messagesQuerySchema, queryOf(request)) }),
    run: async ({ id, page }, { database, context: { actor, shop } }) => listMessages(database, { actor, shop: { id: shop.shopId } }, id, page),
  });
}

export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    status: 201,
    parse: async (incoming) => ({ id: (await params).id, reply: parseWith(replySchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, reply }, { database, context: { actor, shop } }) => sendReply(database, { actor, shop: { id: shop.shopId } }, id, reply),
  });
}
