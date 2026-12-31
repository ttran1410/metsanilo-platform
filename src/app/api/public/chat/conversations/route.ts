import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { startVisitorConversation } from "@/domain/inbox/visitor";
import { limitRequests } from "@/domain/request-limits";
import { parseJson, visitorAddress } from "../../../request";
import { CONVERSATION_LIMIT, firstMessageInput, MAX_CONVERSATION_BYTES } from "../schema";
import { visitorRoute } from "../visitor";

export const runtime = "nodejs";

/** The first message to staff (#1205). It answers the same for a number that is saved and one that is not. */
export async function POST(request: Request) {
  return visitorRoute(request, async (cookieKey) => {
    const parsed = firstMessageInput.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_CONVERSATION_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid message");
    const { visitorKey, message, trail, ...rest } = parsed.data;
    const data = await startVisitorConversation(db(), { ...rest, visitorKey, body: message, asked: trail }, cookieKey, () => limitRequests(db(), CONVERSATION_LIMIT, visitorAddress(request)));
    return { data, status: 201, cookie: visitorKey };
  });
}
