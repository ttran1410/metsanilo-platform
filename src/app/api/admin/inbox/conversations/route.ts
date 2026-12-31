import { listConversations } from "@/domain/inbox/views";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute } from "../../module";
import { inboxContext, parseWith, queryOf, viewSchema } from "../schema";

export const runtime = "nodejs";

/** The conversations of one view, with the count of every view. `q` never goes to a log, an error or the audit log. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "inbox.read",
    parse: async () => ({ query: parseAdminListQuery(request), ...parseWith(viewSchema, { view: queryOf(request).view }) }),
    run: async ({ query, view }, { database, context }) => {
      const { context: inbox, rights } = await inboxContext(database, context);
      return listConversations(database, inbox, query, view, rights);
    },
  });
}
