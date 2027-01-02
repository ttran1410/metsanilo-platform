import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { writeAsVisitor } from "@/domain/inbox/visitor";
import { limitRequests } from "@/domain/request-limits";
import { parseJson, visitorAddress } from "../../../../request";
import { MAX_BODY_BYTES, MESSAGE_LIMIT, nextMessageInput } from "../../schema";
import { visitorRoute } from "../../visitor";

export const runtime = "nodejs";

/** The customer writes more (#1205). The cookie lasts its 30 days again. */
export async function POST(request: Request) {
  return visitorRoute(request, async (key) => {
    const parsed = nextMessageInput.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid message");
    const { message, idempotencyKey, locale } = parsed.data;
    const data = await writeAsVisitor(db(), key, { body: message, idempotencyKey, locale }, () => limitRequests(db(), MESSAGE_LIMIT, visitorAddress(request)));
    return { data, status: 201, cookie: key };
  });
}
