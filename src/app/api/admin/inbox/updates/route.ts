import { inboxUpdates } from "@/domain/inbox/views";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute } from "../../module";
import { inboxContext, parseWith, queryOf, updatesSchema } from "../schema";

export const runtime = "nodejs";

/**
 * What the screen shows, unless it is what the screen got last: it sends the `token` it got as `since`. The list as in
 * `GET /conversations`, and the open conversation with its newest messages.
 */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async () => {
      const { view, conversationId, since } = parseWith(updatesSchema, queryOf(request));
      return { query: parseAdminListQuery(request), view, conversationId, since };
    },
    run: async (input, { database, context }) => {
      const { context: inbox, rights } = await inboxContext(database, context);
      return inboxUpdates(database, inbox, input, rights);
    },
  });
}
