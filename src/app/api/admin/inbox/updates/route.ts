import { cleanUpOnce } from "@/domain/data-cleanup";
import { inboxUpdates } from "@/domain/inbox/views";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute } from "../../module";
import { inboxContext, parseWith, queryOf, updatesSchema } from "../schema";

export const runtime = "nodejs";

/**
 * What the screen shows, unless it is what the screen got last: it sends the `token` it got as `since`. The list as in
 * `GET /conversations`, and the open conversation with its newest messages. Opening the list also deletes what is too old,
 * because nothing runs on a schedule (ADR-0025); the questions after it, every few seconds, do not.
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
      // What is too old is never shown, so a cleanup that fails never stops the list. Only the type: the text can hold data.
      const cleanup = input.since || input.conversationId ? undefined
        : cleanUpOnce(database, "INBOX").catch((error) => console.error("Cleanup failed", { start: "INBOX", errorType: error instanceof Error ? error.name : typeof error }));
      const [updates] = await Promise.all([inboxUpdates(database, inbox, input, rights), cleanup]);
      return updates;
    },
  });
}
