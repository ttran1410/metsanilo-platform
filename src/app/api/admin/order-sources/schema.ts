import { z } from "zod";

const label = z.string().trim().min(2, "Use at least two letters.").max(80, "Use at most 80 letters.");
const fields = z.object({
  key: z.string().trim().min(2, "Use at least two letters.").max(40, "Use at most 40 letters.").regex(/^[A-Z0-9_]+$/, "Use capital letters, digits and _ only."),
  labelFi: label,
  labelEn: label,
  active: z.boolean(),
  sortOrder: z.number({ error: "Use a whole number from 0." }).int("Use a whole number from 0.").min(0, "Use a whole number from 0."),
});

export const orderSourceInput = fields.extend({ active: fields.shape.active.default(true), sortOrder: fields.shape.sortOrder.default(0) });
/** An update has no defaults: a field that is not sent keeps its value (#752). */
export const orderSourceUpdate = fields.partial().extend({ expectedUpdatedAt: z.string().optional() });
