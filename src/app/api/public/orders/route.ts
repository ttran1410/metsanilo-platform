import { db } from "@/db/client";
import { submitOrder } from "@/domain/orders";
import { parseJson } from "../../request";
import { failure, success } from "../../response";

export const runtime = "nodejs";

const MAX_ORDER_BODY_BYTES = 16_384;

export async function POST(request: Request) {
  try {
    const input = await parseJson<unknown>(request, { maxBytes: MAX_ORDER_BODY_BYTES });
    return success(await submitOrder(db(), input), request, 201);
  } catch (error) {
    return failure(error, request);
  }
}
