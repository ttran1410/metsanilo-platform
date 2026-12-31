import { writeNote } from "@/domain/inbox/conversations";
import { executeAdminRoute, parseJson } from "../../../../module";
import { noteSchema, parseWith } from "../../../schema";

export const runtime = "nodejs";

/** A note only staff see, or a phone call they write down. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    status: 201,
    parse: async (incoming) => ({ id: (await params).id, note: parseWith(noteSchema, await parseJson<unknown>(incoming)) }),
    run: async ({ id, note }, { database, context: { actor, shop } }) => writeNote(database, { actor, shop: { id: shop.shopId } }, id, note),
  });
}
