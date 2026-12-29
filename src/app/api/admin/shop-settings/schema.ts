import { z } from "zod";
import { isRefundWindowDays } from "@/domain/refund-window";
import { businessIdProblem } from "@/lib/business-id";

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} letters.`);
const shopName = text(100).min(1, "Write a name.");

export const shopSettingsFields = z.object({
  phone: text(40).optional(),
  email: z.string().trim().email("Write a whole address, such as shop@example.com.").or(z.literal("")).optional(),
  hours: text(120).optional(),
  nameFi: shopName.optional(),
  nameEn: shopName.optional(),
  businessName: text(100).optional(),
  businessId: z.string().trim().superRefine((value, context) => {
    const problem = value ? businessIdProblem(value) : null;
    if (problem) context.addIssue({ code: "custom", message: problem });
  }).optional(),
  howItWorksVisible: z.boolean().optional(),
  aboutUsVisible: z.boolean().optional(),
  reviewsVisible: z.boolean().optional(),
  active: z.boolean().optional(),
  sameDayCutoffEnabled: z.boolean().optional(),
  sameDayCutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time such as 15:00.").optional(),
  refundWindowDays: z.number().refine(isRefundWindowDays, "Choose off, 1, 3 or 7 days.").optional(),
});
