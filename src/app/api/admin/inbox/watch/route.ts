import { z } from "zod";
import { stopWatching, watchToday } from "@/domain/inbox/watch";
import { executeAdminRoute, parseJson } from "../../module";
import { parseWith } from "../schema";

export const runtime = "nodejs";

/** `shown` is who the page showed: null for "I'm watching today", a colleague's ID for "Take over". Never a name. */
const watchSchema = z.object({ shown: z.string().trim().min(1).max(100).nullable() }).strict();

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async (incoming) => parseWith(watchSchema, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => watchToday(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

/** Stop watching today. */
export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    run: async (_input, { database, context: { actor, shop } }) => stopWatching(database, { actor, shop: { id: shop.shopId } }),
  });
}
