import { PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";

test.describe("Take a payment on the order page", { tag: ["@ui", "@money"] }, () => {
  test("a manager records a part payment and sees what is left", async ({
    orderBuilder,
    managerApi,
    orderDetailPage,
  }) => {
    const order = await orderBuilder.create();
    const { takePaymentDialog } = orderDetailPage;
    await orderDetailPage.goto(order.id);

    await orderDetailPage.takePaymentButton.click();
    await expect(takePaymentDialog.amountInput).toHaveValue("35");
    await takePaymentDialog.record("12,50");

    await expect(orderDetailPage.savedMessage(/12,50.* recorded with/)).toBeVisible();
    await expect(takePaymentDialog.root).toBeHidden();
    expect((await managerApi.orders.detail(order.id)).paymentSummary).toMatchObject({
      paidCents: 1250,
      outstandingCents: PRICE_CENTS - 1250,
    });
  });

  test("the dialog says so when the amount is too large, and sends nothing", async ({
    orderBuilder,
    managerApi,
    orderDetailPage,
  }) => {
    const order = await orderBuilder.create();
    const { takePaymentDialog } = orderDetailPage;
    await orderDetailPage.goto(order.id);

    await orderDetailPage.takePaymentButton.click();
    await takePaymentDialog.record("35,01");

    await expect(takePaymentDialog.root).toContainText("is left to pay");
    await expect(takePaymentDialog.root).toBeVisible();
    expect((await managerApi.orders.detail(order.id)).payments).toEqual([]);
  });
});
