import { db } from "@/db/client";
import { submitOrder } from "@/domain/orders";
import { DomainError } from "@/domain/errors";
import { parseJson } from "../../request";
import { failure, success } from "../../response";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 16_384) throw new DomainError("PAYLOAD_TOO_LARGE", "Payload too large", 413);
    return success(await submitOrder(db(), await parseJson<unknown>(request)), request, 201);
  } catch (error) {
    return failure(error, request);
  }
}
