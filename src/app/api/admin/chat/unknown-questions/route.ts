import { listUnknownQuestions } from "@/domain/chat/staff-answers";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** What the chat did not understand in the last 30 days, without names and numbers (#1199). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    run: async (_input, { database, context: { actor, shop } }) => ({ items: await listUnknownQuestions(database, { actor, shop: { id: shop.shopId } }) }),
  });
}
