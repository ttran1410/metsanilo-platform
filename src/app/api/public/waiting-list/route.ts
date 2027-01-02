import { z } from "zod";
import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { IDEMPOTENCY_KEY_MAX_LENGTH, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "@/domain/order-input";
import { limitRequests } from "@/domain/request-limits";
import { joinFromShop } from "@/domain/inbox/waiting-link";
import { assertSameOrigin, parseJson, visitorAddress } from "../../request";
import { failure, success } from "../../response";
import { cookieKey } from "../chat/visitor";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16_384;
/** Decided by the owner on 31 December 2026: 5 sends an hour from one connection. */
const LIMIT = { kind: "waiting_list", max: 5, windowMinutes: 60 };

const wish = z.object({
  productId: z.string().min(1).max(100),
  packageId: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(100),
  fulfillmentDate: z.iso.date().nullable(),
  waitWindow: z.string().min(1).max(150).optional(),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(1).max(40),
  language: z.enum(["fi", "en"]),
  /** The litres the form showed for the whole wish. A page from before #1369 sends none. */
  shownVolumeMl: z.number().int().positive().optional(),
  idempotencyKey: z.string().trim().min(PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
}).refine((value) => (value.fulfillmentDate === null) === (value.waitWindow !== undefined), { path: ["waitWindow"] });

/** A customer asks to be told when a full day frees up (#1195). The answer never says whether the number waited before, or whether the place was linked to the chat in this browser (#1207). */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), LIMIT, visitorAddress(request));
    const parsed = wish.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid waiting list request");
    const response = success(await joinFromShop(db(), parsed.data, cookieKey(request)), request, 201);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return failure(error, request);
  }
}
