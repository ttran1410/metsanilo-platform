import { db } from "@/db/client";
import { orderFromChat } from "@/domain/chat/orders";
import { fromZodError } from "@/domain/errors";
import { limitRequests } from "@/domain/request-limits";
import { parseJson, visitorAddress } from "../../../request";
import { chatOrderInput, MAX_BODY_BYTES, ORDER_LIMIT } from "../schema";
import { visitorRoute } from "../visitor";

export const runtime = "nodejs";

/** The last button of an order in the chat (#1210). It answers as the reservation page does, and never says whether the order was linked to a conversation. */
export async function POST(request: Request) {
  return visitorRoute(request, async (cookieKey) => {
    const parsed = chatOrderInput.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid order request");
    return { data: await orderFromChat(db(), parsed.data, cookieKey, () => limitRequests(db(), ORDER_LIMIT, visitorAddress(request))), status: 201 };
  });
}
