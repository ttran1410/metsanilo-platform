import { newKey } from "@api/ordersApi";
import { FEE_CENTS, PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";
import { expectApiError } from "@helpers/expectApiError";
import { expectMoneyUnchanged } from "@helpers/expectMoneyUnchanged";

test.describe("Payments", { tag: ["@api", "@money"] }, () => {
  test("a full payment settles the order and is saved under the person who took it", async ({
    orderBuilder,
    staffApi,
  }) => {
    const order = await orderBuilder.create();

    const response = await staffApi.orders.pay(order.id, {
      amountCents: PRICE_CENTS,
      method: "MOBILEPAY",
      reference: "till 1",
    });

    expect(response.status()).toBe(201);
    const { payments, paymentSummary } = await staffApi.orders.detail(order.id);
    expect(paymentSummary).toEqual({
      status: "PAID",
      paidCents: PRICE_CENTS,
      refundedCents: 0,
      outstandingCents: 0,
    });
    expect(payments).toEqual([
      expect.objectContaining({
        kind: "PAYMENT",
        amountCents: PRICE_CENTS,
        method: "MOBILEPAY",
        reference: "till 1",
        actorName: "QA Staff",
      }),
    ]);
  });

  test("two part payments add up, and a delivery's fee is part of the total", async ({
    orderBuilder,
    managerApi,
  }) => {
    const order = await orderBuilder.create({ delivery: { feeCents: FEE_CENTS } });
    const total = PRICE_CENTS + FEE_CENTS;

    expect((await managerApi.orders.pay(order.id, { amountCents: 1000 })).status()).toBe(201);
    expect((await managerApi.orders.detail(order.id)).paymentSummary).toMatchObject({
      status: "UNPAID",
      paidCents: 1000,
      outstandingCents: total - 1000,
    });

    expect((await managerApi.orders.pay(order.id, { amountCents: total - 1000 })).status()).toBe(201);
    expect((await managerApi.orders.detail(order.id)).paymentSummary).toMatchObject({
      status: "PAID",
      paidCents: total,
      outstandingCents: 0,
    });
  });

  test("[PAY-01] A payment larger than what is left to pay is refused", async ({
    orderBuilder,
    managerApi,
  }) => {
    const order = await orderBuilder.create({ paidCents: 1000 });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      const response = await managerApi.orders.pay(order.id, { amountCents: PRICE_CENTS - 1000 + 1 });
      await expectApiError(response, 409, "PAYMENT_EXCEEDS_TOTAL");
    });
  });

  test.describe("[PAY-02] The same payment or refund sent twice is saved once", () => {
    test("the same payment sent four times is saved once", async ({ orderBuilder, managerApi }) => {
      const order = await orderBuilder.create();
      const payment = { amountCents: 1000, idempotencyKey: newKey() };

      const responses = await Promise.all([1, 2, 3].map(() => managerApi.orders.pay(order.id, payment)));
      responses.push(await managerApi.orders.pay(order.id, payment));

      expect(responses.map((response) => response.status())).toEqual([201, 201, 201, 201]);
      const { payments, paymentSummary } = await managerApi.orders.detail(order.id);
      expect(payments).toHaveLength(1);
      expect(paymentSummary.paidCents).toBe(1000);
    });

    test("the same refund sent twice is saved once", async ({ orderBuilder, managerApi }) => {
      const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });
      const refund = { amountCents: 500, idempotencyKey: newKey() };

      for (const attempt of [1, 2]) {
        expect((await managerApi.orders.refund(order.id, refund)).status(), `attempt ${attempt}`).toBe(201);
      }

      expect((await managerApi.orders.detail(order.id)).paymentSummary.refundedCents).toBe(500);
    });
  });

  test("a used key with another amount is refused", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();
    const idempotencyKey = newKey();
    expect((await managerApi.orders.pay(order.id, { amountCents: 1000, idempotencyKey })).status()).toBe(201);

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      const response = await managerApi.orders.pay(order.id, { amountCents: 900, idempotencyKey });
      await expectApiError(response, 409, "IDEMPOTENCY_CONFLICT");
    });
  });

  test("two people taking the full payment at the same moment: only one is saved", async ({
    orderBuilder,
    managerApi,
    staffApi,
  }) => {
    const order = await orderBuilder.create();

    const responses = await Promise.all(
      [managerApi, staffApi].map((api) => api.orders.pay(order.id, { amountCents: PRICE_CENTS })),
    );

    expect(responses.map((response) => response.status()).sort()).toEqual([201, 409]);
    await expectApiError(
      responses.find((response) => !response.ok())!,
      409,
      "PAYMENT_EXCEEDS_TOTAL",
    );
    expect((await managerApi.orders.detail(order.id)).payments).toHaveLength(1);
  });

  test("a delivery without a fee takes no payment yet", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ delivery: { feeCents: null } });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.pay(order.id, { amountCents: 1000 }),
        409,
        "DELIVERY_FEE_PENDING",
      );
    });
  });

  test("a cancelled order takes no payment", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();
    await orderBuilder.move(order, "CANCELLED", "Customer is away");

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.pay(order.id, { amountCents: 1000 }),
        409,
        "INVALID_ORDER",
      );
    });
  });

  test("amounts and methods that make no sense are refused", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();
    const wrong = [
      { amountCents: 0 },
      { amountCents: -500 },
      { amountCents: 12.5 },
      { amountCents: "1000" },
      { amountCents: null },
      { amountCents: 1000, method: "GOLD" },
      { amountCents: 1000, idempotencyKey: "" },
    ];

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      for (const payment of wrong) {
        await test.step(JSON.stringify(payment), async () => {
          await expectApiError(await managerApi.orders.pay(order.id, payment), 422, "VALIDATION_ERROR");
        });
      }
    });
  });

  test("only signed-in people with the right may take a payment", async ({
    orderBuilder,
    managerApi,
    contentApi,
    guestApi,
  }) => {
    const order = await orderBuilder.create();

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(await contentApi.orders.pay(order.id, { amountCents: 1000 }), 403, "FORBIDDEN");
      await expectApiError(await guestApi.orders.pay(order.id, { amountCents: 1000 }), 401, "UNAUTHORIZED");
    });
  });
});
