import { z } from "zod";

export const orderSourceInput = z.object({
  key: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/),
  labelFi: z.string().trim().min(2).max(80),
  labelEn: z.string().trim().min(2).max(80),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});