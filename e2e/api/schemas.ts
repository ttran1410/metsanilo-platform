import { z } from "zod";

/** Only what the tests use. Zod ignores the other fields, so a new field in the shop breaks nothing here. */
export const orderSchema = z.object({
  id: z.string(),
  publicReference: z.string(),
  productId: z.string(),
  customerId: z.string().nullable(),
  status: z.string(),
  version: z.number().int(),
  fulfillmentDate: z.string(),
  fulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]),
  itemSubtotalCents: z.number().int(),
  deliveryFeeCents: z.number().int().nullable(),
  finalTotalCents: z.number().int().nullable(),
});

export const paymentSchema = z.object({
  id: z.string(),
  kind: z.enum(["PAYMENT", "REFUND"]),
  amountCents: z.number().int(),
  method: z.string(),
  reference: z.string().nullable(),
});

export const orderDetailSchema = z.object({
  order: orderSchema,
  payments: z.array(paymentSchema.extend({ actorName: z.string().nullable() })),
  paymentSummary: z.object({
    status: z.string(),
    paidCents: z.number().int(),
    refundedCents: z.number().int(),
    outstandingCents: z.number().int(),
  }),
  audit: z.array(z.object({ action: z.string() })),
});

export const customerSchema = z.object({ id: z.string() });
export const orderLinkSchema = z.object({ link: z.object({ path: z.string() }) });
export const handoverSchema = z.object({ order: orderSchema, payment: paymentSchema.nullable() });
export const productSchema = z.object({
  product: z.object({ id: z.string() }),
  packages: z.tuple([z.object({ id: z.string() })]).rest(z.object({ id: z.string() })),
});
export const seasonListSchema = z.array(z.object({ id: z.string(), nameEn: z.string(), status: z.string() }));
export const settingsSchema = z.object({
  active: z.boolean(),
  sameDayCutoffEnabled: z.boolean(),
  orderPageVisible: z.boolean(),
  reviewsVisible: z.boolean(),
});
export const paymentMethodsSchema = z.array(z.object({ method: z.string(), enabled: z.boolean() }));
export const daysSchema = z.object({
  rows: z.array(
    z.object({
      availability: z.object({
        id: z.string(),
        version: z.number().int(),
        productId: z.string(),
        capacityMl: z.number().int(),
        reservedMl: z.number().int(),
      }),
    }),
  ),
});
export const newUserSchema = z.object({ temporaryPassword: z.string() });

export const errorSchema = z.object({
  code: z.string(),
  message: z.string().min(1),
  correlationId: z.string().min(1),
});

export type Order = z.infer<typeof orderSchema>;
export type OrderDetail = z.infer<typeof orderDetailSchema>;
