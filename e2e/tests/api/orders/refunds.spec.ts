import { newKey } from "@api/ordersApi";
import { PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";
import { expectApiError } from "@helpers/expectApiError";
import { expectMoneyUnchanged } from "@helpers/expectMoneyUnchanged";

test.describe("Refunds", { tag: ["@api", "@money"] }, () => {
  test("[PAY-05] A part refund keeps the order picked up, and the rest makes it refunded", async ({
    orderBuilder,
    managerApi,
  }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });

    expect(
      (await managerApi.orders.refund(order.id, { amountCents: 500, reason: "Soft berries" })).status(),
    ).toBe(201);
    const part = await managerApi.orders.detail(order.id);
    expect(part.order.status).toBe("PICKED_UP");
    expect(part.paymentSummary).toEqual({
      status: "PARTIALLY_REFUNDED",
      paidCents: PRICE_CENTS,
      refundedCents: 500,
      outstandingCents: 0,
    });
    expect(part.payments).toContainEqual(
      expect.objectContaining({
        kind: "REFUND",
        amountCents: 500,
        reference: "Soft berries",
        actorName: "QA Manager",
      }),
    );

    expect((await managerApi.orders.refund(order.id, { amountCents: PRICE_CENTS - 500 })).status()).toBe(201);
    const full = await managerApi.orders.detail(order.id);
    expect(full.order.status).toBe("REFUNDED");
    expect(full.paymentSummary).toMatchObject({ status: "REFUNDED", refundedCents: PRICE_CENTS });
  });

  test("[PAY-06] The money of a cancelled order can be returned, and the order stays cancelled", async ({
    orderBuilder,
    managerApi,
  }) => {
    const order = await orderBuilder.create({ paidCents: PRICE_CENTS });
    await orderBuilder.move(order, "CANCELLED", "Customer is away");

    expect((await managerApi.orders.refund(order.id, { amountCents: PRICE_CENTS })).status()).toBe(201);

    const detail = await managerApi.orders.detail(order.id);
    expect(detail.order.status).toBe("CANCELLED");
    expect(detail.paymentSummary).toMatchObject({ status: "REFUNDED", refundedCents: PRICE_CENTS });
  });

  test("[PAY-11] Nobody can return more than the customer paid", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: 2000 });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.refund(order.id, { amountCents: 2001 }),
        409,
        "REFUND_EXCEEDS_PAID",
      );
    });
  });

  test("two full refunds at the same moment: only one is saved", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });

    const responses = await Promise.all(
      [1, 2].map(() => managerApi.orders.refund(order.id, { amountCents: PRICE_CENTS })),
    );

    expect(responses.map((response) => response.status()).sort()).toEqual([201, 409]);
    await expectApiError(
      responses.find((response) => !response.ok())!,
      409,
      "REFUND_EXCEEDS_PAID",
    );
    expect((await managerApi.orders.detail(order.id)).paymentSummary.refundedCents).toBe(PRICE_CENTS);
  });

  test("the same refund sent twice is saved once", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });
    const refund = { amountCents: 500, idempotencyKey: newKey() };

    for (const attempt of [1, 2]) {
      expect((await managerApi.orders.refund(order.id, refund)).status(), `attempt ${attempt}`).toBe(201);
    }

    expect((await managerApi.orders.detail(order.id)).paymentSummary.refundedCents).toBe(500);
  });

  test("an order that is still open cannot be refunded", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ status: "READY", paidCents: PRICE_CENTS });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.refund(order.id, { amountCents: 500 }),
        409,
        "INVALID_ORDER",
      );
    });
  });

  test("a refund needs an amount and a reason", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      for (const refund of [
        { amountCents: 0 },
        { amountCents: 500, reason: "" },
        { amountCents: 500, reason: "x" },
        { amountCents: 500, reason: "   " },
      ]) {
        await test.step(JSON.stringify(refund), async () => {
          await expectApiError(await managerApi.orders.refund(order.id, refund), 422, "VALIDATION_ERROR");
        });
      }
    });
  });

  test("nobody can mark an order as refunded without returning money", async ({
    orderBuilder,
    managerApi,
  }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      const response = await managerApi.orders.setStatus(order.id, "REFUNDED", order.version, "Refunded");
      await expectApiError(response, 409, "INVALID_TRANSITION");
    });
  });

  test("[PAY-07] Staff without the refund right cannot return money", async ({
    orderBuilder,
    managerApi,
    staffApi,
    guestApi,
  }) => {
    const order = await orderBuilder.create({ status: "PICKED_UP", paidCents: PRICE_CENTS });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(await staffApi.orders.refund(order.id, { amountCents: 500 }), 403, "FORBIDDEN");
      await expectApiError(await guestApi.orders.refund(order.id, { amountCents: 500 }), 401, "UNAUTHORIZED");
    });
  });
});
