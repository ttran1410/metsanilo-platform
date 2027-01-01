import { PRICE_CENTS } from "@data/orderBuilder";
import { expect, test } from "@fixtures/shopTest";

test(
  "[PAY-09] Customers pay when they get the berries. Staff can hand over unpaid after an extra question, and the order stays Unpaid",
  { tag: ["@ui", "@money"] },
  async ({ orderBuilder, managerApi, orderDetailPage }) => {
    const order = await orderBuilder.create({ status: "READY", inDays: 0 });
    const saved = () => managerApi.orders.detail(order.id);
    await orderDetailPage.goto(order.id);

    await orderDetailPage.takeStep("Hand over");
    await expect(orderDetailPage.unpaidDialog).toContainText("35 €");
    expect((await saved()).order.status).toBe("READY");
    await orderDetailPage.unpaidDialog.getByRole("button", { name: "Hand over, pay later" }).click();

    await expect(orderDetailPage.savedMessage("35 € is still to pay")).toBeVisible();
    expect(await saved()).toMatchObject({
      order: { status: "PICKED_UP" },
      paymentSummary: { status: "UNPAID", outstandingCents: PRICE_CENTS },
    });

    await orderDetailPage.takeStep("Take payment");
    await orderDetailPage.takePaymentDialog.recordButton.click();
    await expect(orderDetailPage.savedMessage("recorded with")).toBeVisible();
    expect((await saved()).paymentSummary).toMatchObject({ status: "PAID", outstandingCents: 0 });
  },
);
