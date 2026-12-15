import { z } from "zod";

export const fulfillmentLocationInput = z.object({
  type: z.enum(["PICKUP", "DELIVERY_ORIGIN"]),
  nameFi: z.string().trim().min(2).max(120),
  nameEn: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  instructionsFi: z.string().max(1000).default(""),
  instructionsEn: z.string().max(1000).default(""),
  active: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});