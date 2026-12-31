import { db } from "@/db/client";
import { askChat, type ChatQuestion } from "@/domain/chat";
import { fromZodError } from "@/domain/errors";
import { limitRequests } from "@/domain/request-limits";
import { assertSameOrigin, parseJson, visitorAddress } from "../../../request";
import { failure, success } from "../../../response";
import { assertMayPreview } from "../preview";
import { MAX_BODY_BYTES, QUESTION_LIMIT, questionInput } from "../schema";

export const runtime = "nodejs";

/** A typed question or a topic button (#1199). The question is only in the body, and no error or log repeats it. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), QUESTION_LIMIT, visitorAddress(request));
    const parsed = questionInput.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid question");
    const { preview, ...question } = parsed.data;
    if (preview) await assertMayPreview(request);
    const response = success(await askChat(db(), question as ChatQuestion, { preview }), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
