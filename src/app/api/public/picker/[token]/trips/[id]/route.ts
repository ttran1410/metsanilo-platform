import { z } from "zod";
import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { answerOwnTrip, PICKER_ANSWER_LIMIT } from "@/domain/picker-links";
import { limitRequests } from "@/domain/request-limits";
import { assertSameOrigin, parseJson, visitorAddress } from "../../../../../request";
import { failure, success } from "../../../../../response";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 1024;

const answer = z.object({
  answer: z.enum(["COMING", "NOT_COMING"]),
  tripVersion: z.number().int().min(1),
});

/** "I'm coming" or "I can't come" from the picker's own page (#1190). Answers the page as it is now. */
export async function PUT(request: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), PICKER_ANSWER_LIMIT, visitorAddress(request));
    const parsed = answer.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid answer");
    const { token, id } = await params;
    const response = success(await answerOwnTrip(db(), token, { tripId: id, ...parsed.data }), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
