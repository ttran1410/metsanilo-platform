import { db } from "@/db/client";
import { askChat, type ChatMessage } from "@/domain/chat";
import { fromZodError } from "@/domain/errors";
import { limitRequests } from "@/domain/request-limits";
import { assertSameOrigin, parseJson, visitorAddress } from "../../../request";
import { failure, success } from "../../../response";
import { assertMayPreview } from "../preview";
import { MAX_BODY_BYTES, QUESTION_LIMIT, questionInput } from "../schema";

export const runtime = "nodejs";

/** A typed question, a topic button (#1199), or a step of an order that is saved nowhere (#1210). The question is only in the body, and no error or log repeats it. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), QUESTION_LIMIT, visitorAddress(request));
    const parsed = questionInput.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid question");
    const { preview, ...message } = parsed.data;
    if (preview) await assertMayPreview(request);
    const response = success(await askChat(db(), message as ChatMessage, { preview }), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
