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

/** The list of orders, with what a customer chose and typed. */
export const savedOrdersSchema = z.object({
  items: z.array(
    orderSchema.extend({
      quantity: z.number().int(),
      volumeMl: z.number().int(),
      customerName: z.string(),
      mobile: z.string().nullable(),
      streetAddress: z.string().nullable(),
      postalCode: z.string().nullable(),
      city: z.string().nullable(),
    }),
  ),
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
const packageSchema = z.object({ id: z.string(), volumeMl: z.number().int() });
export const productSchema = z.object({
  product: z.object({ id: z.string() }),
  packages: z.array(packageSchema),
});
export const seasonListSchema = z.array(z.object({ id: z.string(), nameEn: z.string(), status: z.string() }));
export const seasonDetailSchema = z.object({
  season: z.object({ id: z.string(), status: z.string(), startDate: z.string(), endDate: z.string() }),
  assignments: z.array(
    z.object({
      productId: z.string(),
      startDate: z.string(),
      endDate: z.string(),
      status: z.string(),
      usage: z.object({ orderCount: z.number(), plannedDays: z.number() }),
    }),
  ),
});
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
export const salesReportSchema = z.object({
  sales: z.object({ fulfilledOrders: z.number(), fulfilledSalesCents: z.number() }),
});
export const newUserSchema = z.object({ temporaryPassword: z.string() });

export const errorSchema = z.object({
  code: z.string(),
  message: z.string().min(1),
  correlationId: z.string().min(1),
});

export type Order = z.infer<typeof orderSchema>;
export type OrderDetail = z.infer<typeof orderDetailSchema>;
