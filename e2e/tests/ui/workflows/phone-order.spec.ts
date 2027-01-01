import { readData } from "@api/readData";
import { customerSchema } from "@api/schemas";
import { PRICE_CENTS } from "@data/orderBuilder";
import { shopIsReady } from "@data/shopIsReady";
import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-04] A regular customer calls, and staff save the order during the call",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi, { nextDayToo: true });
    const { page, ownOrderPage } = customer;
    const { newOrderPage, orderDetailPage } = staff;
    const name = `Matti ${berry.run}`;
    const tomorrow = shopDay(1);
    const saved = () => managerApi.orders.detail(orderDetailPage.orderId());

    const matti = await test.step("Tomorrow has 20 L too, and Matti is a saved customer", async () => {
      expect(await managerApi.catalog.reservedMl(berry.productId, tomorrow)).toBe(0);
      const answer = await managerApi.customers.create({
        name,
        mobile: berry.mobile,
        preferredLanguage: "en",
      });
      return readData(answer, customerSchema);
    });

    await test.step("Matti calls. Staff type his number and choose him from the suggestions: his name is filled in", async () => {
      await newOrderPage.goto();
      await newOrderPage.chooseCustomerByNumber(berry.mobile.replace("+358", "0"), name);
      await expect(newOrderPage.name).toHaveValue(name);
    });

    // Both days have 20 L, so the number alone would also find today when tomorrow is the 20th.
    await test.step("Staff choose 5 L for tomorrow: the form shows the price and the litres left", async () => {
      await newOrderPage.chooseBerries(
        berry.name,
        "5 litres",
        new RegExp(`^(?!Today)\\S+ ${Number(tomorrow.slice(8))}\\b`),
      );
      await expect(newOrderPage.form.getByText("15 L left after this order")).toBeVisible();
      await expect(newOrderPage.form.getByText("35 €").first()).toBeVisible();
    });

    await test.step("Staff create and confirm it at once: 5 L of tomorrow are reserved, and the order belongs to Matti", async () => {
      await newOrderPage.createAndConfirm();
      expect((await saved()).order).toMatchObject({ status: "CONFIRMED", customerId: matti.id });
      expect(await managerApi.catalog.reservedMl(berry.productId, tomorrow)).toBe(5000);
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(0);
    });

    await test.step("Matti opens the private link from the message: his page says confirmed", async () => {
      await page.goto(await orderDetailPage.linkInMessageTo("Matti"));
      await expect(ownOrderPage.heading("Your reservation is confirmed")).toBeVisible();
    });

    await test.step("Staff pick the berries, take 35 € in cash and hand them over: the order is paid and picked up", async () => {
      await orderDetailPage.takeStep("Start picking");
      await orderDetailPage.takeStep("Mark ready");
      await orderDetailPage.takeCashAnd("Hand over", "35 €");
      await expect(orderDetailPage.savedMessage("Handed over")).toBeVisible();
      const { order, payments, paymentSummary } = await saved();
      expect(order.status).toBe("PICKED_UP");
      expect(paymentSummary).toMatchObject({ status: "PAID", paidCents: PRICE_CENTS, outstandingCents: 0 });
      expect(payments).toMatchObject([{ method: "CASH" }]);
    });
  },
);
