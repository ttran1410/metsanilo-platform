import { z } from "zod";
import { DELETION_REASON_LENGTH } from "@/domain/order-deletion";

export const batchOrderIdsSchema = z
  .array(z.string().refine((id) => id.trim().length > 0, "Order IDs must not be empty."))
  .min(1, "At least one order ID is required.")
  .max(100, "A batch may contain at most 100 order IDs.")
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate order IDs are not allowed.");

/** What deleting an order for good asks for; the domain checks the number against the order (#1120). */
export const orderNumberSchema = z.string().trim().min(1).max(40);
export const deletionReasonSchema = z.string().trim().min(DELETION_REASON_LENGTH.min).max(DELETION_REASON_LENGTH.max);