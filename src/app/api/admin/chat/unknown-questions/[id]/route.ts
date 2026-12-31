import { answerUnknownQuestion } from "@/domain/chat/staff-answers";
import { executeAdminRoute, parseJson } from "../../../module";
import { parseWith, unknownCommand } from "../../schema";

export const runtime = "nodejs";

/** Teaches the chat words from a missed question, or ignores it. Both delete the question. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(unknownCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, input }, { database, context: { actor, shop } }) => answerUnknownQuestion(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
