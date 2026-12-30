import { z } from "zod";
import { DomainError } from "./errors";
import { readPhone } from "./phone-number";

/** Longest idempotency key any order channel accepts. */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 64;
/** Shortest idempotency key the public storefront accepts; it sends a UUID (36 characters). */
export const PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH = 16;
/** Shortest idempotency key the staff external-order channel accepts. */
export const EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH = 1;

export const orderInputSchema = z
  .object({
    locale: z.enum(["fi", "en"]),
    productId: z.string().min(1).max(100),
    packageId: z.string().min(1).max(100),
    quantity: z.number().int().min(1).max(100),
    fulfillmentDate: z.iso.date(),
    fulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]),
    customerName: z.string().trim().min(2).max(120),
    mobile: z.string().trim().max(30).optional(),
    email: z.preprocess((value) => typeof value === "string" ? value.trim().toLowerCase() : value, z.union([z.email().max(254), z.literal("")]).optional()),
    streetAddress: z.string().trim().max(160).optional(),
    postalCode: z.string().trim().max(10).optional(),
    city: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(1000).optional(),
    facebookProfile: z.string().trim().max(200).optional(),
    marketingConsent: z.boolean().optional(),

    idempotencyKey: z.string().min(PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
  })
  .superRefine((input, ctx) => {
    if (!input.mobile && !input.facebookProfile) {
      ctx.addIssue({ code: "custom", path: ["mobile"], message: "REQUIRED" });
    }
    if (input.fulfillmentMethod === "DELIVERY") {
      if (!input.streetAddress || input.streetAddress.trim().length < 2) {
        ctx.addIssue({ code: "custom", path: ["streetAddress"], message: "REQUIRED" });
      }
      if (input.postalCode && !/^\d{5}$/.test(input.postalCode)) {
        ctx.addIssue({ code: "custom", path: ["postalCode"], message: "INVALID_POSTAL_CODE" });
      }
    }
  });


export type OrderInput = z.infer<typeof orderInputSchema>;

/** The number as it is saved, null when none was given, or a refusal whose field code says what is wrong with it. */
export function normalizeMobile(value: string | null | undefined) {
  if (!value?.trim()) return null;
  const reading = readPhone(value);
  if (reading.problem) throw new DomainError("VALIDATION_ERROR", "Invalid phone number", 422, { mobile: reading.problem });
  return reading.saved;
}

export function normalizeEmail(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase() ?? "";
  return normalized || null;
}
