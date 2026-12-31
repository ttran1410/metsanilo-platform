import { markSeen, markUnread } from "@/domain/inbox/conversations";
import { executeAdminRoute, parseJson } from "../../../../module";
import { parseWith, readSchema } from "../../../schema";

export const runtime = "nodejs";

/** The person's own mark: `seen` moves it to a message they saw, `unread` back to new. Colleagues' marks stay. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async (incoming) => ({ id: (await params).id, mark: parseWith(readSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, mark }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if ("seen" in mark) await markSeen(database, context, id, mark.seen);
      else await markUnread(database, context, id);
      return null;
    },
  });
}
