import { z } from "zod";

const name = z.string().trim().min(2, "Use at least two letters.").max(120, "Use at most 120 letters.");
const instructions = z.string().max(1000, "Use at most 1,000 letters.");
const fields = z.object({
  type: z.enum(["PICKUP", "DELIVERY_ORIGIN"]),
  nameFi: name,
  nameEn: name,
  address: z.string().trim().min(2, "Write the street and the town.").max(240, "Use at most 240 letters."),
  instructionsFi: instructions,
  instructionsEn: instructions,
  active: z.boolean(),
  isDefault: z.boolean(),
});

export const fulfillmentLocationInput = fields.extend({ instructionsFi: instructions.default(""), instructionsEn: instructions.default(""), active: fields.shape.active.default(true), isDefault: fields.shape.isDefault.default(false) });
/** An update has no defaults: a field that is not sent keeps its value (#752). */
export const fulfillmentLocationUpdate = fields.partial().extend({ expectedUpdatedAt: z.string().optional() });
