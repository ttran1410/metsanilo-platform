import { FEE_CENTS, PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";
import { expectApiError } from "@helpers/expectApiError";
import { expectMoneyUnchanged } from "@helpers/expectMoneyUnchanged";

test.describe("Delivery fee", { tag: ["@api", "@money"] }, () => {
  for (const { name, feeCents } of [
    { name: "a fee", feeCents: FEE_CENTS },
    { name: "free delivery", feeCents: 0 },
  ]) {
    test(`${name} makes the total known`, async ({ orderBuilder, staffApi }) => {
      const order = await orderBuilder.create({ delivery: { feeCents: null } });
      expect(order).toMatchObject({ deliveryFeeCents: null, finalTotalCents: null });

      expect((await staffApi.orders.setDeliveryFee(order.id, feeCents, order.version)).status()).toBe(200);

      const detail = await staffApi.orders.detail(order.id);
      expect(detail.order).toMatchObject({
        itemSubtotalCents: PRICE_CENTS,
        deliveryFeeCents: feeCents,
        finalTotalCents: PRICE_CENTS + feeCents,
        version: order.version + 1,
      });
      expect(detail.paymentSummary.outstandingCents).toBe(PRICE_CENTS + feeCents);
    });
  }

  test("a fee based on an old copy of the order is refused", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ delivery: { feeCents: null } });
    expect((await managerApi.orders.setDeliveryFee(order.id, FEE_CENTS, order.version)).status()).toBe(200);

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.setDeliveryFee(order.id, 900, order.version),
        409,
        "STALE_VERSION",
      );
    });
  });

  test("a pickup has no delivery fee", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      await expectApiError(
        await managerApi.orders.setDeliveryFee(order.id, FEE_CENTS, order.version),
        409,
        "INVALID_ORDER",
      );
    });
  });

  test("a negative, broken or missing fee is refused", async ({ orderBuilder, managerApi }) => {
    const order = await orderBuilder.create({ delivery: { feeCents: null } });

    await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
      for (const fee of [-1, 7.5, "800", null]) {
        await test.step(String(fee), async () => {
          await expectApiError(
            await managerApi.orders.setDeliveryFee(order.id, fee, order.version),
            422,
            "VALIDATION_ERROR",
          );
        });
      }
    });
  });

  for (const { when, wanted } of [
    { when: "the first payment", wanted: { paidCents: 1000 } },
    { when: "the order has left", wanted: { status: "OUT_FOR_DELIVERY" } },
  ] as const) {
    test(`[PAY-10] After a payment, or after the order left, staff cannot change the fee. A manager can: ${when}`, async ({
      orderBuilder,
      managerApi,
      staffApi,
    }) => {
      const order = await orderBuilder.create({ delivery: { feeCents: FEE_CENTS }, ...wanted });

      await expectMoneyUnchanged(managerApi.orders, order.id, async () => {
        await expectApiError(
          await staffApi.orders.setDeliveryFee(order.id, 900, order.version),
          403,
          "FORBIDDEN",
        );
      });

      expect((await managerApi.orders.setDeliveryFee(order.id, 900, order.version)).status()).toBe(200);
      expect((await managerApi.orders.detail(order.id)).order.finalTotalCents).toBe(PRICE_CENTS + 900);
    });
  }
});
