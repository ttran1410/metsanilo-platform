import { z } from "zod";

export const batchOrderIdsSchema = z
  .array(z.string().refine((id) => id.trim().length > 0, "Order IDs must not be empty."))
  .min(1, "At least one order ID is required.")
  .max(100, "A batch may contain at most 100 order IDs.")
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate order IDs are not allowed.");