import { z } from "zod";
import { PICKER_PAYMENT_METHODS, PURCHASE_LIST_CHOICES, PURCHASE_VIEWS } from "@/domain/berry-purchase-values";
import { fromZodError } from "@/domain/errors";

/** Shapes only. The domain checks the quality check, litres, days and prices. There is no price here: the server takes its own. */
const purchase = {
  pickerId: z.string().min(1).max(100),
  cleanMl: z.number().int(),
  needsCleaningMl: z.number().int(),
  qualityPassed: z.boolean().default(false),
  paidMethod: z.enum(PICKER_PAYMENT_METHODS).optional(),
  idempotencyKey: z.string().min(8).max(100),
};
const expectedVersion = z.number().int().positive();

export const tripPurchaseCommand = z.object({ ...purchase, /** The trip the person saw, so an old price is refused. */ expectedVersion });
export const purchaseWithoutTripCommand = z.object({ ...purchase, productId: z.string().min(1).max(100), businessDate: z.string().max(10), priceVersion: z.number().int().positive() });
export const changePurchaseCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pay"), method: z.enum(PICKER_PAYMENT_METHODS), paidOn: z.string().max(10), expectedVersion }),
  z.object({ action: z.literal("cancel"), reason: z.string().max(2000), expectedVersion }),
]);
export const purchaseFilters = z.object({ view: z.enum(PURCHASE_VIEWS).optional(), berry: z.string().max(100).optional() });
export const purchaseListCommand = z.object({ year: z.number().int().min(2000).max(9999), which: z.enum(PURCHASE_LIST_CHOICES) });
/** How many old purchases the person saw. */
export const deleteOldPurchasesCommand = z.object({ count: z.number().int().positive() });

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid purchase input");
  return parsed.data;
}
