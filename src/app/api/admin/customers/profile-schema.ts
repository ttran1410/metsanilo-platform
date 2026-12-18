import { z } from "zod";

export const customerProfileSchema = z.object({
  streetAddress: z.string().trim().max(200).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  preferredFulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]).nullable().optional(),
  preferredLanguage: z.enum(["fi", "en"]).nullable().optional(),
});
