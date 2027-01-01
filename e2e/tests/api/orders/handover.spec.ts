import { newKey } from "@api/ordersApi";
import { readData } from "@api/readData";
import { handoverSchema } from "@api/schemas";
import { FEE_CENTS, PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";
import { expectApiError } from "@helpers/expectApiError";
import { expectMoneyUnchanged } from "@helpers/expectMoneyUnchanged";

test.describe("Handover with its payment", { tag: ["@api", "@money"] }, () => {
  test("an order can leave unpaid and be paid later", async ({ orderBuilder, staffApi }) => {
    const order = await orderBuilder.create({ status: "READY" });

    const answer = await readData(
      await staffApi.orders.handOver(order.id, { expectedVersion: order.version }),
      handoverSchema,
    );
    expect(answer).toMatchObject({ order: { status: "PICKED_UP" }, payment: null });
    expect((await staffApi.orders.detail(order.id)).paymentSummary).toMatchObject({
      status: "UNPAID",
      outstandingCents: PRICE_CENTS,
    });

    expect((await staffApi.orders.pay(order.id, { amountCents: PRICE_CENTS })).status()).toBe(201);
    expect((await staffApi.orders.detail(order.id)).paymentSummary.status).toBe("PAID");
  });

  test.describe('[PAY-04] "Pay and hand over" saves both or nothing', () => {
    for (const { name, wanted, total, status } of [
      { name: "a pickup", wanted: { status: "READY" }, total: PRICE_CENTS, status: "PICKED_UP" },
      {
        name: "a delivery",
        wanted: { status: "OUT_FOR_DELIVERY", delivery: { feeCents: FEE_CENTS } },
        total: PRICE_CENTS + FEE_CENTS,
        status: "DELIVERED",
      },
    ] as const) {
      test(`${name} is paid and handed over in one step`, async ({ orderBuilder, staffApi }) => {
        const order = await orderBuilder.create(wanted);

        const answer = await readData(
          await staffApi.orders.handOver(order.id, {
            expectedVersion: order.version,
            payment: { amountCents: total, method: "CASH" },
          }),
          handoverSchema,
        );

        expect(answer.order.status).toBe(status);
        expect(answer.payment).toMatchObject({ amountCents: total, method: "CASH" });
        const detail = await staffApi.orders.detail(order.id);
        expect(detail.order).toMatchObject({ status, version: order.version + 1 });
        expect(detail.paymentSummary).toMatchObject({ status: "PAID", outstandingCents: 0 });
      });
    }

    test("a refused payment also stops the handover", async ({ orderBuilder, staffApi }) => {
      const order = await orderBuilder.create({ status: "READY" });

      await expectMoneyUnchanged(staffApi.orders, order.id, async () => {
        const response = await staffApi.orders.handOver(order.id, {
          expectedVersion: order.version,
          payment: { amountCents: PRICE_CENTS + 1, method: "CASH" },
        });
        await expectApiError(response, 409, "PAYMENT_EXCEEDS_TOTAL");
      });
    });

    for (const { name, wanted, versionStep, code } of [
      {
        name: "somebody changed the order",
        wanted: { status: "READY" },
        versionStep: -1,
        code: "STALE_VERSION",
      },
      {
        name: "the order is not ready",
        wanted: { status: "CONFIRMED" },
        versionStep: 0,
        code: "INVALID_TRANSITION",
      },
      {
        name: "the delivery has not left",
        wanted: { status: "READY", delivery: { feeCents: FEE_CENTS } },
        versionStep: 0,
        code: "INVALID_TRANSITION",
      },
    ] as const) {
      test(`a refused handover takes no payment: ${name}`, async ({ orderBuilder, staffApi }) => {
        const order = await orderBuilder.create(wanted);

        await expectMoneyUnchanged(staffApi.orders, order.id, async () => {
          const response = await staffApi.orders.handOver(order.id, {
            expectedVersion: order.version + versionStep,
            payment: { amountCents: PRICE_CENTS, method: "CASH" },
          });
          await expectApiError(response, 409, code);
        });
      });
    }
  });

  test("the same handover sent four times happens once", async ({ orderBuilder, staffApi }) => {
    const order = await orderBuilder.create({ status: "READY" });
    const handover = {
      expectedVersion: order.version,
      payment: { amountCents: PRICE_CENTS, method: "CASH" as const },
      idempotencyKey: newKey(),
    };

    const responses = await Promise.all([1, 2, 3].map(() => staffApi.orders.handOver(order.id, handover)));
    responses.push(await staffApi.orders.handOver(order.id, handover));

    expect(responses.map((response) => response.status())).toEqual([200, 200, 200, 200]);
    const detail = await staffApi.orders.detail(order.id);
    expect(detail.order.version).toBe(order.version + 1);
    expect(detail.payments).toHaveLength(1);
  });
});
