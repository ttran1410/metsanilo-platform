import { addAnswer, listAnswers } from "@/domain/chat/staff-answers";
import { executeAdminRoute, parseJson } from "../../module";
import { addCommand, parseWith } from "../schema";

export const runtime = "nodejs";

/** Every answer of the website chat, with how often it was asked and helped (#1206). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    run: async (_input, { database, context: { actor, shop } }) => ({ items: await listAnswers(database, { actor, shop: { id: shop.shopId } }) }),
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.manage",
    status: 201,
    parse: async (incoming) => parseWith(addCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => addAnswer(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
