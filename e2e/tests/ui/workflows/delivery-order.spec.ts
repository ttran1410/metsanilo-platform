import { PRICE_CENTS } from "@data/orderBuilder";
import { shopIsReady } from "@data/shopIsReady";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-02] A delivery order, from the reservation to a part refund",
  { tag: ["@ui", "@workflow", "@money"] },
  async ({ customer, staff, manager, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { page, reservePage, ownOrderPage } = customer;
    const { orderDetailPage } = staff;
    const name = `Eino ${berry.run}`;
    const saved = () => managerApi.orders.detail(orderDetailPage.orderId());

    await test.step("The customer reserves 5 L to their home and leaves the postcode empty: the fee is agreed later", async () => {
      await reservePage.goto();
      await reservePage.fillIn(
        berry.name,
        { name, mobile: berry.mobile },
        { street: "Testikatu 2", city: "Pori" },
      );
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
      await reservePage.ownPageLink.click();
      await expect(page.getByText("Delivery price is agreed separately")).toBeVisible();
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(5000);
    });

    await test.step("Staff phone the customer, confirm, pick the berries and mark the order ready", async () => {
      await orderDetailPage.openNewOrderOf(name);
      await orderDetailPage.confirmAfterContact("Phone");
      await orderDetailPage.takeStep("Start picking");
      await orderDetailPage.takeStep("Mark ready");
      await expect(orderDetailPage.savedMessage("Order ready")).toBeVisible();
    });

    await test.step("Staff set the agreed fee of 9 €: the total is 44 €", async () => {
      await orderDetailPage.setDeliveryFee("9");
      await expect(orderDetailPage.savedMessage("Delivery fee is")).toBeVisible();
      expect((await saved()).order).toMatchObject({
        deliveryFeeCents: 900,
        finalTotalCents: PRICE_CENTS + 900,
      });
    });

    await test.step("Staff send it out: the customer's page says that the berries are on the way", async () => {
      await orderDetailPage.takeStep("Send out");
      await expect(orderDetailPage.savedMessage("Order on the way")).toBeVisible();
      await page.reload();
      await expect(ownOrderPage.heading("Your berries are on the way")).toBeVisible();
    });

    await test.step("The customer pays 44 € in cash at the door: the order is paid and delivered", async () => {
      await orderDetailPage.takeCashAnd("Mark delivered", "44 €");
      await expect(orderDetailPage.savedMessage("Delivered")).toBeVisible();
      const { order, payments, paymentSummary } = await saved();
      expect(order.status).toBe("DELIVERED");
      expect(paymentSummary).toMatchObject({ status: "PAID", paidCents: 4400, outstandingCents: 0 });
      expect(payments).toMatchObject([{ method: "CASH" }]);
    });

    await test.step("Some berries were soft, so the manager returns 4 €: the order stays delivered, and the shop keeps 40 €", async () => {
      await manager.orderDetailPage.goto(orderDetailPage.orderId());
      await manager.orderDetailPage.returnMoney("4", "Soft berries");
      await expect(manager.orderDetailPage.savedMessage("recorded as returned")).toBeVisible();
      const { order, paymentSummary } = await saved();
      expect(order.status).toBe("DELIVERED");
      expect(paymentSummary).toMatchObject({
        status: "PARTIALLY_REFUNDED",
        paidCents: 4400,
        refundedCents: 400,
      });
    });
  },
);
