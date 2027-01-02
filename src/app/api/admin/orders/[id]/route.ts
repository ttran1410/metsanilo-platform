import { deleteAdminOrder, getAdminOrderDetail, getAdminOrderEditData, updateAdminOrder, visibleChangedOrder } from "@/domain/admin-order-actions";
import { DomainError, fromZodError } from "@/domain/errors";
import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../module";
import { deletionReasonSchema, orderNumberSchema } from "../batch-utils";
import { assertMayAnswer, customerAnswers } from "../customer-answers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.read",
    parse: async () => (await params).id,
    run: async (orderId, { database, context: { actor, shop } }) =>
      new URL(request.url).searchParams.get("view") === "edit"
        ? getAdminOrderEditData(database, { actor, shop: { id: shop.shopId } }, orderId)
        : getAdminOrderDetail(database, { actor, shop: { id: shop.shopId } }, orderId),
  });
}

const updateSchema = z.object({
  expectedVersion: z.number().int(),
  productId: z.string().optional(),
  packageId: z.string().optional(),
  quantity: z.number().int().min(1).max(100).optional(),
  fulfillmentDate: z.string().optional(),
  fulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]).optional(),
  orderSource: z.string().optional(),
  facebookProfile: z.string().nullable().optional(),
  customerName: z.string().trim().min(2).max(120).optional(),
  mobile: z.string().trim().max(40).nullable().optional(),
  email: z.string().nullable().optional(),
  streetAddress: z.string().nullable().optional(),
  postalCode: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  deliveryFeeCents: z.number().int().nonnegative().nullable().optional(),
  agreedItemSubtotalCents: z.number().int().nonnegative().optional(),
  adjustmentReason: z.string().optional(),
  /** What the form showed for changed berries; another price or litres now refuses the change (#1367). */
  shownSubtotalCents: z.number().int().nonnegative().optional(),
  shownVolumeMl: z.number().int().positive().optional(),
  locale: z.enum(["fi", "en"]).optional(),
  profileSaveIntent: z.enum(["SAVE", "ORDER_ONLY"]).optional(),
  expectedCustomerVersion: z.number().int().positive().optional(),
  customerId: z.string().min(1).max(100).nullable().optional(),
  customerAnswers,
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.update",
    parse: async (incoming) => parseJson<Record<string, unknown>>(incoming),
    run: async (body, { database, context }) => {
      const { actor, shop } = context;
      const { id } = await params;
      if (body?.action === "transition") {
        throw new DomainError("VALIDATION_ERROR", "Order status transitions must use POST /api/admin/orders/{id}/status", 422);
      }

      const parsed = updateSchema.safeParse({ ...body, orderId: id });
      if (!parsed.success) {
        throw fromZodError(parsed.error, "Unable to update order details. Please check input fields.");
      }
      await assertMayAnswer(context, parsed.data.customerAnswers);
      const actionContext = { actor, shop: { id: shop.shopId } };
      return visibleChangedOrder(database, actionContext, await updateAdminOrder(database, actionContext, { ...parsed.data, orderId: id }));
    },
  });
}

const deleteSchema = z.object({ publicReference: orderNumberSchema, reason: deletionReasonSchema }).strict();

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.delete",
    parse: async (incoming) => {
      const parsed = deleteSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Give the order's number and a reason.");
      return { ...parsed.data, orderId: (await params).id };
    },
    run: async (input, { database, context: { actor, shop } }) => deleteAdminOrder(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
