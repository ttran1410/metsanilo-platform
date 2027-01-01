import { z } from "zod";
import { LEVEL_PERIOD_MONTHS } from "@/domain/customer-levels";
import { readPhone, type PhoneCountry } from "@/domain/phone-number";
import { isRefundWindowDays } from "@/domain/refund-window";
import { phoneProblemText } from "@/app/phone-text";
import { businessIdProblem } from "@/lib/business-id";

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} letters.`);
/** Both languages always have one: the customer reads it before writing to staff (#1206). */
const promise = text(120).min(1, "Write when you answer, in both languages.");
const shopName = text(100).min(1, "Write a name.");

const atLeastOne = z.number("Write a number.").int("Write a whole number.").min(1, "Use 1 or more.").max(1_000_000, "Use a smaller number.");
export const customerLevelsSchema = z.object({
  periodMonths: z.number().refine((months) => (LEVEL_PERIOD_MONTHS as readonly number[]).includes(months), "Choose 12, 24 or 36 months, or all time.").nullable(),
  vipMinOrders: atLeastOne,
  vipMinVolumeMl: atLeastOne,
  regularMinOrders: atLeastOne,
}).refine((rule) => rule.regularMinOrders < rule.vipMinOrders, { path: ["regularMinOrders"], message: "Use fewer orders than for a VIP." });

const answerTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time such as 15:00.");
/** When staff answer the website chat (#1438). */
export const answerHoursSchema = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1, "Choose at least one day."),
  from: answerTime,
  to: answerTime,
}).refine(({ from, to }) => from < to, { path: ["to"], message: "Choose a later time than the first one." });

/** `country` is the one that is saved now: a number without a code was typed beside its code, also when the same save moves the shop. */
export const shopSettingsFields = (country: PhoneCountry) => z.object({
  // Saved in the international form, like the numbers of customers (#1157).
  phone: text(40).transform((value, context) => {
    const { saved, problem } = value ? readPhone(value, country) : { saved: value };
    if (problem) context.addIssue({ code: "custom", message: phoneProblemText.en[problem] });
    return saved ?? value;
  }).optional(),
  country: z.string().optional(),
  // The web shop refuses a city of one letter.
  usualCity: text(100).refine((city) => city.length !== 1, "Write at least 2 letters.").optional(),
  timezone: z.string().optional(),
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
  pickersVisible: z.boolean().optional(),
  waitingListVisible: z.boolean().optional(),
  orderPageVisible: z.boolean().optional(),
  visitCountingEnabled: z.boolean().optional(),
  chatEnabled: z.boolean().optional(),
  chatStaffEnabled: z.boolean().optional(),
  chatOrdersEnabled: z.boolean().optional(),
  chatPromiseFi: promise.optional(),
  chatPromiseEn: promise.optional(),
  answerHours: answerHoursSchema.optional(),
  active: z.boolean().optional(),
  sameDayCutoffEnabled: z.boolean().optional(),
  sameDayCutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time such as 15:00.").optional(),
  refundWindowDays: z.number().refine(isRefundWindowDays, "Choose off, 1, 3 or 7 days.").optional(),
  customerLevels: customerLevelsSchema.optional(),
});
