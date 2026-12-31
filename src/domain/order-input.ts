import { z } from "zod";
import { DomainError } from "./errors";
import { readPhone, type PhoneCountry } from "./phone-number";
import { isPostcode, POSTCODE_MAX_LENGTH } from "./postcode";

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
    postalCode: z.string().trim().max(POSTCODE_MAX_LENGTH).optional(),
    city: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(1000).optional(),
    facebookProfile: z.string().trim().max(200).optional(),
    marketingConsent: z.boolean().optional(),
    /** What the page showed for the whole order, without delivery. Only compared, never used; a page from before #1365 sends none. */
    shownSubtotalCents: z.number().int().nonnegative().optional(),
    shownVolumeMl: z.number().int().positive().optional(),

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
    }
  });


export type OrderInput = z.infer<typeof orderInputSchema>;

/** The number as it is saved, null when none was given, or a refusal whose field code says what is wrong with it. `country` is the shop's. */
export function normalizeMobile(value: string | null | undefined, country: PhoneCountry) {
  if (!value?.trim()) return null;
  const reading = readPhone(value, country);
  if (reading.problem) throw new DomainError("VALIDATION_ERROR", "Invalid phone number", 422, { mobile: reading.problem });
  return reading.saved;
}

/** The postcode as it is saved, null when none was given, or a refusal. `country` is the shop's. */
export function normalizePostcode(value: string | null | undefined, country: PhoneCountry) {
  const postcode = value?.trim();
  if (!postcode) return null;
  if (!isPostcode(postcode, country)) throw new DomainError("VALIDATION_ERROR", "Invalid postcode", 422, { postalCode: "INVALID_POSTAL_CODE" });
  return postcode;
}

/** The address as it is saved, null when none was given, or a refusal. */
export function readEmail(value: string | null | undefined) {
  const email = normalizeEmail(value);
  if (email && !z.email().max(254).safeParse(email).success) throw new DomainError("VALIDATION_ERROR", "Invalid email", 422, { email: "INVALID_EMAIL" });
  return email;
}

export function normalizeEmail(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase() ?? "";
  return normalized || null;
}
