import { z } from "zod";
import { visibleChangedOrder } from "@/domain/admin-order-actions";
import { createAdminExternalOrder } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH, IDEMPOTENCY_KEY_MAX_LENGTH } from "@/domain/order-input";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";
import { assertMayAnswer, customerAnswers } from "../customer-answers";

export const runtime = "nodejs";
const command = z.object({
  productId: z.string(),
  packageId: z.string(),
  quantity: z.number().int().min(1).max(100),
  fulfillmentDate: z.iso.date(),
  /** "Take this order anyway" on a closed day; needs `orders.override_closed_date` (#712). */
  allowDateOverride: z.boolean().optional(),
  fulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]),
  customerId: z.string().min(1).optional(),
  expectedCustomerVersion: z.number().int().positive().optional(),
  customerAnswers,
  profileSaveIntent: z.enum(["SAVE", "ORDER_ONLY"]).optional(),
  locale: z.enum(["fi", "en"]).optional(),
  customerName: z.string(),
  mobile: z.string().optional(),
  email: z.string().optional(),
  facebookProfile: z.string().optional(),
  streetAddress: z.string().optional(),
  postalCode: z.string().optional(),
  city: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(["NEW", "CONFIRMED"]),
  /** A built-in source or one that the shop added; the domain checks it (#1430). */
  source: z.string(),
  deliveryFeeCents: z.number().int().nonnegative().optional(),
  /** The price agreed for the berries; another price than the catalog's needs `orders.pricing` and a reason (#947). */
  agreedItemSubtotalCents: z.number().int().nonnegative().optional(),
  adjustmentReason: z.string().optional(),
  /** What the form showed; another price or litres now refuses the order (#1367). */
  shownSubtotalCents: z.number().int().nonnegative().optional(),
  shownVolumeMl: z.number().int().positive().optional(),
  idempotencyKey: z.string().trim().min(EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH),
  /** The place in line this order answers; it closes with the order or not at all (#1195). */
  waitingEntry: z.object({ id: z.string().min(1), expectedVersion: z.number().int().positive() }).optional(),
  /** The conversation it was agreed in; the link is saved with the order or not at all (#1204). */
  conversationId: z.string().min(1).max(100).optional(),
  /** A test order; the domain lets only an admin make one (#1509). */
  isTest: z.boolean().optional(),
});

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.create",
    status: 201,
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid external order payload");
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      if (input.profileSaveIntent === "SAVE") await assertAdminPermission(context, "customers.write");
      await assertMayAnswer(context, input.customerAnswers);
      // The same right as confirming an order that is already saved (#937).
      if (input.status === "CONFIRMED") await assertAdminPermission(context, "orders.transition");
      if (input.waitingEntry) await assertAdminPermission(context, "waiting_list.write");
      if (input.conversationId) await assertAdminPermission(context, "inbox.reply");
    },
    run: async (input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      return visibleChangedOrder(database, actionContext, await createAdminExternalOrder(database, actionContext, input));
    },
  });
}

