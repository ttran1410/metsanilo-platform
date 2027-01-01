import type { APIResponse } from "@playwright/test";
import type { ShopApi } from "@api/shopApi";
import { readData } from "@api/readData";
import { orderSchema, productSchema, type Order } from "@api/schemas";
import { shopDay } from "@environment/settings";

export const PRICE_CENTS = 3500;
export const FEE_CENTS = 800;

/** The steps an order goes through before the wanted status. */
const STEPS = {
  CONFIRMED: [],
  READY: ["PICKING", "READY"],
  PICKED_UP: ["PICKING", "READY", "PICKED_UP"],
  OUT_FOR_DELIVERY: ["PICKING", "READY", "OUT_FOR_DELIVERY"],
  DELIVERED: ["PICKING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"],
} as const;

interface Wanted {
  status?: keyof typeof STEPS;
  /** A delivery. `null`: its fee is not set yet. */
  delivery?: { feeCents: number | null };
  paidCents?: number;
}

/** Makes orders through the shop's own API, each with its own product, so tests can run side by side. All have the same date. */
export class OrderBuilder {
  constructor(private readonly api: ShopApi) {}

  async create({ status = "CONFIRMED", delivery, paidCents }: Wanted = {}): Promise<Order> {
    const run = crypto.randomUUID().slice(0, 8);
    const day = shopDay(7);
    const { product, packages } = await readData(
      await this.api.catalog.createProduct({
        nameFi: `QA-marja ${run}`,
        nameEn: `QA berry ${run}`,
        availableFrom: shopDay(0),
        availableThrough: shopDay(30),
        packages: [{ labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: PRICE_CENTS }],
      }),
      productSchema,
      201,
    );
    accepted(await this.api.catalog.openDay(product.id, day, 50_000));

    let order = await readData(
      await this.api.orders.createByPhone({
        productId: product.id,
        packageId: packages[0].id,
        quantity: 1,
        fulfillmentDate: day,
        fulfillmentMethod: delivery ? "DELIVERY" : "PICKUP",
        customerName: `QA Customer ${run}`,
        email: `qa-${run}@example.com`,
        ...(delivery && { streetAddress: "Testikatu 2", postalCode: "28100", city: "Pori" }),
        ...(delivery?.feeCents != null && { deliveryFeeCents: delivery.feeCents }),
        status: "CONFIRMED",
        source: "PHONE",
      }),
      orderSchema,
      201,
    );
    if (paidCents) accepted(await this.api.orders.pay(order.id, { amountCents: paidCents }));
    for (const step of STEPS[status]) order = await this.move(order, step);
    return order;
  }

  /** Moves the order one step and returns it with its new version. */
  async move(order: Order, status: string, reason?: string) {
    return readData(await this.api.orders.setStatus(order.id, status, order.version, reason), orderSchema);
  }
}

/** Preparing a test must never fail silently. */
function accepted(response: APIResponse) {
  if (!response.ok())
    throw new Error(`Preparing the test failed: ${response.url()} answered ${response.status()}`);
}
