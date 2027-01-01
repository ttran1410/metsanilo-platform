import type { APIRequestContext } from "@playwright/test";
import { orderDetailSchema, savedOrdersSchema } from "./schemas";
import { readData } from "./readData";

export type PaymentMethod = "CASH" | "BANK_TRANSFER" | "MOBILEPAY" | "CARD" | "OTHER";

export interface PhoneOrder {
  productId: string;
  packageId: string;
  quantity: number;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerName: string;
  /** One of the two, so the customer can be reached. */
  mobile?: string;
  email?: string;
  streetAddress?: string;
  postalCode?: string;
  city?: string;
  deliveryFeeCents?: number;
  status: "NEW" | "CONFIRMED";
  source: "PHONE";
}

/** Sends requests and returns the raw answers. `detail` is the exception: every test reads it. */
export class OrdersApi {
  readonly path = "/api/admin/orders";

  constructor(private readonly request: APIRequestContext) {}

  createByPhone(order: PhoneOrder) {
    return this.request.post(`${this.path}/external`, { data: { idempotencyKey: newKey(), ...order } });
  }

  async detail(orderId: string) {
    return readData(await this.request.get(`${this.path}/${orderId}`), orderDetailSchema);
  }

  /** The orders that the search of the list finds, such as by a customer's name or a reservation number. */
  async search(q: string) {
    return (await readData(await this.request.get(this.path, { params: { q } }), savedOrdersSchema)).items;
  }

  /** The customer's private page of this order. */
  makeLink(orderId: string) {
    return this.request.post(`${this.path}/${orderId}/link`, { data: {} });
  }

  setStatus(orderId: string, status: string, expectedVersion: number, reason?: string) {
    return this.request.post(`${this.path}/${orderId}/status`, { data: { status, expectedVersion, reason } });
  }

  /** `payment` may hold wrong values, to test that the shop refuses them. */
  pay(
    orderId: string,
    payment: { amountCents: unknown; method?: unknown; reference?: string; idempotencyKey?: string },
  ) {
    return this.request.post(`${this.path}/${orderId}/payment`, {
      data: { method: "CASH", idempotencyKey: newKey(), ...payment },
    });
  }

  refund(
    orderId: string,
    refund: { amountCents: unknown; method?: unknown; reason?: string; idempotencyKey?: string },
  ) {
    return this.request.post(`${this.path}/${orderId}/refund`, {
      data: { method: "CASH", reason: "Soft berries", idempotencyKey: newKey(), ...refund },
    });
  }

  setDeliveryFee(orderId: string, deliveryFeeCents: unknown, expectedVersion: number) {
    return this.request.put(`${this.path}/${orderId}/delivery-fee`, {
      data: { deliveryFeeCents, expectedVersion },
    });
  }

  handOver(
    orderId: string,
    handover: {
      expectedVersion: number;
      payment?: { amountCents: number; method: PaymentMethod };
      idempotencyKey?: string;
    },
  ) {
    return this.request.post(`${this.path}/${orderId}/handover`, {
      data: { idempotencyKey: newKey(), ...handover },
    });
  }
}

/** The shop saves one payment or order per key, however often it is sent. */
export const newKey = () => crypto.randomUUID();
