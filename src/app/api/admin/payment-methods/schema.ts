import { z } from "zod";
import { PAYMENT_METHODS } from "@/domain/payment-methods";

export const paymentMethodCommand = z.object({
  method: z.enum(PAYMENT_METHODS),
  enabled: z.boolean(),
  instructionsFi: z.string().nullable().optional(),
  instructionsEn: z.string().nullable().optional(),
  merchantDetailsJson: z.string().nullable().optional(),
  expectedUpdatedAt: z.string().optional(),
});