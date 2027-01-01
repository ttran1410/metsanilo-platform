import { PRICE_CENTS } from "@data/orderBuilder";
import { shopIsReady } from "@data/shopIsReady";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-01] A pickup order, from the reservation to the review",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, content, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { page, reservePage, ownOrderPage } = customer;
    const { orderDetailPage } = staff;
    const name = `Aino ${berry.run}`;
    const reviewText = `Sweet berries, easy pickup ${berry.run}`;
    const reservedMl = () => managerApi.catalog.reservedMl(berry.productId, berry.day);

    await test.step("The customer reserves 5 L for pickup today: the shop keeps 5 L and gives a private link", async () => {
      await reservePage.goto();
      await reservePage.fillIn(berry.name, { name, mobile: berry.mobile });
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
      await reservePage.ownPageLink.click();
      await expect(ownOrderPage.heading("we have your reservation")).toBeVisible();
      expect(await reservedMl()).toBe(5000);
    });

    await test.step("Staff open the new order, phone the customer and confirm: the customer's page says confirmed", async () => {
      await orderDetailPage.openNewOrderOf(name);
      await orderDetailPage.confirmAfterContact("Phone");
      await expect(orderDetailPage.savedMessage("Order confirmed")).toBeVisible();
      await page.reload();
      await expect(ownOrderPage.heading("Your reservation is confirmed")).toBeVisible();
    });

    await test.step("Staff pick the berries and mark the order ready: the customer's page says ready", async () => {
      await orderDetailPage.takeStep("Start picking");
      await orderDetailPage.takeStep("Mark ready");
      await expect(orderDetailPage.savedMessage("Order ready")).toBeVisible();
      await page.reload();
      await expect(ownOrderPage.heading("Your berries are ready")).toBeVisible();
    });

    await test.step("The customer pays 35 € in cash and gets the berries: the order is paid and picked up, and the 5 L stay used", async () => {
      await orderDetailPage.takeCashAnd("Hand over", "35 €");
      await expect(orderDetailPage.savedMessage("Handed over")).toBeVisible();
      const { order, payments, paymentSummary } = await managerApi.orders.detail(orderDetailPage.orderId());
      expect(order.status).toBe("PICKED_UP");
      expect(paymentSummary).toMatchObject({ status: "PAID", paidCents: PRICE_CENTS, outstandingCents: 0 });
      expect(payments).toMatchObject([{ method: "CASH" }]);
      expect(await reservedMl()).toBe(5000);
    });

    await test.step("The customer writes a review on the private page, without a code: it waits for the shop", async () => {
      await page.reload();
      await ownOrderPage.review("Excellent", reviewText);
      await expect(ownOrderPage.heading("Thank you for the review!")).toBeVisible();
      await page.goto("/en/reviews");
      await expect(page.getByText(reviewText)).toBeHidden();
    });

    await test.step('The content creator publishes it: the shop shows it with "Verified buyer"', async () => {
      await content.reviewsPage.publish(reviewText);
      await expect(async () => {
        await page.reload();
        await expect(page.getByRole("article").filter({ hasText: reviewText })).toContainText(
          "Verified buyer",
          { timeout: 1_000 },
        );
      }).toPass({ timeout: 10_000 });
    });
  },
);
