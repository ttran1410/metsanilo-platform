import { z } from "zod";
import { fromZodError } from "@/domain/errors";
import { PICKER_LEVEL_FIELDS } from "@/domain/picker-price-values";

/** Cents for one litre, or null for empty. The domain checks the amounts and that Needs cleaning is not above Clean. */
const cents = z.number().int("Use whole cents.").nullable();

export const savePickerPriceCommand = z.object({
  cleanCents: cents,
  needsCleaningCents: cents,
  /** 0 when the person saw no saved price. */
  expectedVersion: z.number().int().min(0),
  expectedUpdatedAt: z.string().optional(),
});

const levelTexts = z.object(Object.fromEntries(PICKER_LEVEL_FIELDS.map((field) => [field, z.string()])) as Record<(typeof PICKER_LEVEL_FIELDS)[number], z.ZodString>).partial();
/** The changed texts, and the texts the person loaded, compared exactly. */
export const savePickerLevelsCommand = levelTexts.extend({ expected: levelTexts.optional() });

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid picker price input");
  return parsed.data;
}
