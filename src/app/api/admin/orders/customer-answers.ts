import { z } from "zod";
import { CONTACT_FIELDS } from "@/domain/customer-search";
import { assertAdminPermission, type AdminExecutionContext } from "../module";

const customer = { customerId: z.string().min(1).max(100), version: z.number().int().positive() };
/** What staff answered about who orders (#1176). */
export const customerAnswers = z.array(z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("SHARED"), ...customer }),
  z.object({ answer: z.enum(["NEW_OWNER", "SAVE", "ONCE"]), field: z.enum(CONTACT_FIELDS), ...customer }),
  z.object({ answer: z.literal("NEW_CUSTOMER"), customerIds: z.array(z.string().min(1).max(100)).min(1).max(200) }),
])).max(10).optional();

/** Sharing a number, a new owner and a saved number change a customer, so an order that asks for one needs that right too. */
export async function assertMayAnswer(context: AdminExecutionContext, answers: z.infer<typeof customerAnswers>) {
  if (answers?.some(({ answer }) => answer !== "ONCE" && answer !== "NEW_CUSTOMER")) await assertAdminPermission(context, "customers.write");
}
