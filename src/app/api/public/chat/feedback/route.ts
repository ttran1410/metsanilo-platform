import { db } from "@/db/client";
import { chatFeedback, type TopicKey } from "@/domain/chat";
import { fromZodError } from "@/domain/errors";
import { limitRequests } from "@/domain/request-limits";
import { assertSameOrigin, parseJson, visitorAddress } from "../../../request";
import { failure, success } from "../../../response";
import { FEEDBACK_LIMIT, MAX_BODY_BYTES, feedbackInput } from "../schema";

export const runtime = "nodejs";

/** "Did this help?" (#1199). Only counted for the day and the topic. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), FEEDBACK_LIMIT, visitorAddress(request));
    const parsed = feedbackInput.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid feedback");
    await chatFeedback(db(), { ...parsed.data, topic: parsed.data.topic as TopicKey });
    const response = success({}, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
