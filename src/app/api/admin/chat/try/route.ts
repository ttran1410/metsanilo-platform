import { tryQuestion } from "@/domain/chat/staff-answers";
import { executeAdminRoute, parseJson } from "../../module";
import { parseWith, tryCommand } from "../schema";

export const runtime = "nodejs";

/** "Try a question" (#1206). A POST so that the question is in no web address; it changes, counts and keeps nothing. */
export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async (incoming) => parseWith(tryCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => tryQuestion(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
