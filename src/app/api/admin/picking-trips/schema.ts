import { z } from "zod";
import { fromZodError } from "@/domain/errors";

/** Shapes only. The domain checks days, times, places and prices, the same as the page. */
const details = { businessDate: z.string().max(10), startTime: z.string().max(5), endTime: z.string().max(5), meetingPlace: z.string().max(400), places: z.number().int() };
const prices = { cleanCents: z.number().int().nullable(), needsCleaningCents: z.number().int().nullable() };
const expected = { expectedVersion: z.number().int().positive(), expectedUpdatedAt: z.string().optional() };

export const createTripCommand = z.object({ productId: z.string().min(1).max(100), ...details, ...prices, idempotencyKey: z.string().min(8).max(100) });

export const changeTripCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("change"), ...details, ...expected }),
  z.object({ action: z.literal("prices"), ...prices, ...expected }),
  z.object({ action: z.literal("cancel"), ...expected }),
]);

/** The trip version the person saw, so a yes to an old price or day is refused. */
export const tripAnswerCommand = z.object({ answer: z.enum(["COMING", "NOT_COMING"]), expectedVersion: z.number().int().positive() });

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid picking trip input");
  return parsed.data;
}
