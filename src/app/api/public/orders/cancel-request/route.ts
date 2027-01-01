import { z } from "zod";
import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { askToCancel } from "@/domain/order-links";
import { limitRequests } from "@/domain/request-limits";
import { PrivateLinkToken } from "@/lib/private-link";
import { assertSameOrigin, parseJson, visitorAddress } from "../../../request";
import { failure, success } from "../../../response";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 1024;
const LIMIT = { kind: "cancel_request", max: 10, windowMinutes: 60 };

/** The secret of the order's private link, in the body: an address ends up in logs. */
const input = z.object({ linkToken: z.string().max(100) }).strict();

/** "I can't come" or "I can't take the delivery" from the page of an order (#1221). Safe to repeat. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const parsed = input.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid request to cancel");
    await limitRequests(db(), LIMIT, visitorAddress(request));
    await askToCancel(db(), PrivateLinkToken.read(parsed.data.linkToken));
    return success({ asked: true }, request);
  } catch (error) {
    return failure(error, request);
  }
}
