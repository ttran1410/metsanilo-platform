import { z } from "zod";
import { fromZodError } from "@/domain/errors";
import { EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH, IDEMPOTENCY_KEY_MAX_LENGTH } from "@/domain/order-input";
import { WAITING_LIST_ACTIONS, WAITING_LIST_ASKED_VIA, WAITING_LIST_STAFF_SOURCES, WAITING_LIST_VIEWS } from "@/domain/waiting-list-values";

const expected = { expectedVersion: z.number().int().positive() };

export const addCommand = z.object({
  productId: z.string().min(1),
  packageId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
  fulfillmentDate: z.iso.date(),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(1).max(40),
  language: z.enum(["fi", "en"]),
  source: z.enum(WAITING_LIST_STAFF_SOURCES),
  idempotencyKey: z.string().trim().min(EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
});

export const changeCommand = z.object({ ...expected, action: z.enum(WAITING_LIST_ACTIONS), via: z.enum(WAITING_LIST_ASKED_VIA).optional(), otherDay: z.boolean().optional() });

export const deleteCommand = z.object({ ...expected, reason: z.string() });

export const filterSchema = z.object({ view: z.enum(WAITING_LIST_VIEWS).optional(), productId: z.string().min(1).optional(), date: z.iso.date().optional() });

/** At most 62 days, the longest view of Availability. */
export const daysQuery = z.object({ from: z.iso.date(), to: z.iso.date(), productId: z.string().min(1).optional() })
  .refine(({ from, to }) => from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 62, { message: "Choose at most 62 days", path: ["to"] });

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid waiting list inputs");
  return parsed.data;
}
