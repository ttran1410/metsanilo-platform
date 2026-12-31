import { z } from "zod";
import { db } from "@/db/client";
import { fromZodError } from "@/domain/errors";
import { IDEMPOTENCY_KEY_MAX_LENGTH, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "@/domain/order-input";
import { PICKER_EXPERIENCES, PICKER_TRAP_FIELD } from "@/domain/picker-values";
import { applyAsPicker } from "@/domain/pickers";
import { limitRequests } from "@/domain/request-limits";
import { assertSameOrigin, parseJson, visitorAddress } from "../../request";
import { failure, success } from "../../response";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16_384;
/** Agreed on 31 December 2026: 5 sends in 15 minutes from one connection, as the page tells. */
const LIMIT = { kind: "picker_application", max: 5, windowMinutes: 15 };

const application = z.object({
  name: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(1).max(40),
  town: z.string().trim().min(2).max(120),
  weekdays: z.boolean(),
  evenings: z.boolean(),
  weekends: z.boolean(),
  hasCar: z.boolean(),
  experience: z.enum(PICKER_EXPERIENCES),
  message: z.string().max(1000).nullish(),
  language: z.enum(["fi", "en"]),
  confirmedAdultInFinland: z.literal(true),
  idempotencyKey: z.string().trim().min(PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
  [PICKER_TRAP_FIELD]: z.string().max(500).optional(),
}).refine(({ weekdays, evenings, weekends }) => weekdays || evenings || weekends, { path: ["weekdays"], message: "Choose at least one" });

/**
 * Somebody signs up as a picker in the shop (#1186). The answer never says whether the number is known; only a number
 * that is wrong in itself is told. A filled trap field is a robot: it hears the same thanks, and nothing is saved.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES });
    await limitRequests(db(), LIMIT, visitorAddress(request));
    const parsed = application.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid picker application");
    const { [PICKER_TRAP_FIELD]: trap, ...input } = parsed.data;
    const response = success(await applyAsPicker(db(), { ...input, robot: !!trap }), request, 201);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return failure(error, request);
  }
}

