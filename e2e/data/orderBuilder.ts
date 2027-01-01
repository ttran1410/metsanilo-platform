import type { APIResponse } from "@playwright/test";
import type { ShopApi } from "@api/shopApi";
import { readData } from "@api/readData";
import { orderSchema, productSchema, seasonListSchema, type Order } from "@api/schemas";
import { shopDay } from "@environment/settings";

export const PRICE_CENTS = 3500;
export const FEE_CENTS = 800;
/** The sign-in step opens this season. Every berry of the tests has its harvest in it. */
export const season = {
  nameFi: "QA-kausi",
  nameEn: "QA season",
  startDate: shopDay(0),
  endDate: shopDay(30),
};

/** The steps an order goes through before the wanted status. */
const STEPS = {
  NEW: [],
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
  /** 0: for today. */
  inDays?: number;
}

/** Makes orders through the shop's own API, each with its own berry, so tests can run side by side. All have the same date. */
export class OrderBuilder {
  constructor(private readonly api: ShopApi) {}

  /** A berry with a 5 L package for 35 €, and no harvest yet. `tenLitresToo`: a second package of 10 L for 70 €. */
  async berry({ tenLitresToo = false } = {}) {
    const run = crypto.randomUUID().slice(0, 8);
    const names = { nameFi: `QA-marja ${run}`, nameEn: `QA berry ${run}` };
    const { product, packages } = await readData(
      await this.api.catalog.createProduct({
        ...names,
        availableFrom: season.startDate,
        availableThrough: season.endDate,
        packages: [
          { labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: PRICE_CENTS },
          ...(tenLitresToo
            ? [{ labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10_000, priceCents: 2 * PRICE_CENTS }]
            : []),
        ],
      }),
      productSchema,
      201,
    );
    return {
      run,
      name: names.nameEn,
      nameFi: names.nameFi,
      // A number of its own, so the shop sees a new customer every time.
      mobile: `+35840${String(parseInt(run, 16) % 10_000_000).padStart(7, "0")}`,
      productId: product.id,
      // By size: the shop lists the default package first, and that is the 10 L one when there is one.
      packageId: packages.find(({ volumeMl }) => volumeMl === 5000)!.id,
      /** Only with `tenLitresToo`. */
      tenLitresPackageId: packages.find(({ volumeMl }) => volumeMl === 10_000)?.id,
    };
  }

  /** A berry that customers can reserve: in an open harvest, with 20 L on one day, or also on the day after it. */
  async berryForSale({ inDays = 7, nextDayToo = false, tenLitresToo = false } = {}) {
    const day = shopDay(inDays);
    const nextDay = shopDay(inDays + 1);
    const berry = await this.berry({ tenLitresToo });
    const seasons = await readData(await this.api.catalog.seasons(), seasonListSchema);
    const { id: seasonId } = seasons.find(({ nameEn }) => nameEn === season.nameEn)!;
    accepted(
      await this.api.catalog.openHarvest(seasonId, {
        productId: berry.productId,
        startDate: season.startDate,
        endDate: season.endDate,
        days: nextDayToo ? [day, nextDay] : [day],
        capacityMl: 20_000,
      }),
    );
    return {
      ...berry,
      day,
      /** Only for sale with `nextDayToo`. */
      nextDay,
    };
  }

  async create({ status = "CONFIRMED", delivery, paidCents, inDays }: Wanted = {}): Promise<Order> {
    const { run, day, productId, packageId } = await this.berryForSale({ inDays });
    let order = await readData(
      await this.api.orders.createByPhone({
        productId,
        packageId,
        quantity: 1,
        fulfillmentDate: day,
        fulfillmentMethod: delivery ? "DELIVERY" : "PICKUP",
        customerName: `QA Customer ${run}`,
        email: `qa-${run}@example.com`,
        ...(delivery && { streetAddress: "Testikatu 2", postalCode: "28100", city: "Pori" }),
        ...(delivery?.feeCents != null && { deliveryFeeCents: delivery.feeCents }),
        status: status === "NEW" ? "NEW" : "CONFIRMED",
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
