import { readData } from "@api/readData";
import { salesReportSchema } from "@api/schemas";
import { PRICE_CENTS } from "@data/orderBuilder";
import { shopIsReady } from "@data/shopIsReady";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-12] Anna asks the shop to forget her",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, content, manager, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { page, reservePage, ownOrderPage } = customer;
    const { orderDetailPage } = staff;
    const { customerProfilePage } = manager;
    const anna = { name: `Anna ${berry.run}`, mobile: berry.mobile };
    const lastDigits = berry.mobile.slice(-4);
    const reviewText = `Lovely berries, thank you ${berry.run}`;
    const review = page.getByRole("article").filter({ hasText: reviewText });
    const sales = async () =>
      (await readData(await managerApi.reports.sales(berry.productId, berry.day), salesReportSchema)).sales;
    let privateLink = "";

    await test.step("Anna reserved 5 L, paid 35 € and got her berries", async () => {
      await reservePage.goto();
      await reservePage.fillIn(berry.name, anna);
      await reservePage.send();
      await reservePage.ownPageLink.click();
      await expect(ownOrderPage.heading("we have your reservation")).toBeVisible();
      privateLink = page.url();
      await orderDetailPage.openNewOrderOf(anna.name);
      await orderDetailPage.confirmAfterContact("Phone");
      await orderDetailPage.takeStep("Start picking");
      await orderDetailPage.takeStep("Mark ready");
      await orderDetailPage.takeCashAnd("Hand over", "35 €");
      await expect(orderDetailPage.savedMessage("Handed over")).toBeVisible();
    });

    await test.step("She wrote a review with her private link, and the shop shows it with her name", async () => {
      await page.goto(privateLink);
      await ownOrderPage.review("Excellent", reviewText);
      await expect(ownOrderPage.heading("Thank you for the review!")).toBeVisible();
      await content.reviewsPage.publish(reviewText);
      await expect(async () => {
        await page.goto("/en/reviews");
        await expect(review).toContainText("Anna", { timeout: 1_000 });
      }).toPass({ timeout: 10_000 });
    });

    const dialog =
      await test.step("Anna calls and asks to be forgotten. The manager opens her page and sees what will be erased and what stays", async () => {
        const { order } = await managerApi.orders.detail(orderDetailPage.orderId());
        await customerProfilePage.goto(order.customerId!);
        await expect(customerProfilePage.heading(anna.name)).toBeVisible();
        await expect(customerProfilePage.text(lastDigits).first()).toBeVisible();
        const opened = await customerProfilePage.openErase(anna.name);
        for (const words of [
          "Name, phone, email",
          "Name on 1 review",
          "1 order and its total",
          "Review text and stars",
        ])
          await expect(opened.getByText(words)).toBeVisible();
        return opened;
      });

    await test.step("The manager erases her. Her name and number are gone from her page", async () => {
      await dialog.getByRole("button", { name: "Erase personal data" }).click();
      await expect(customerProfilePage.heading("Anonymized customer")).toBeVisible();
      await expect(customerProfilePage.text(anna.name)).toHaveCount(0);
      await expect(customerProfilePage.text(lastDigits)).toHaveCount(0);
    });

    await test.step("Her review is still in the shop, without her name", async () => {
      await expect(async () => {
        await page.goto("/en/reviews");
        await expect(review).toContainText("Anonymous customer", { timeout: 1_000 });
      }).toPass({ timeout: 10_000 });
      await expect(review).not.toContainText("Anna");
    });

    await test.step("Her private link no longer works", async () => {
      await page.goto(privateLink);
      await expect(ownOrderPage.heading("This link does not work")).toBeVisible();
    });

    await test.step("The order still counts in the sales: 35 €", async () => {
      expect(await sales()).toEqual({ fulfilledOrders: 1, fulfilledSalesCents: PRICE_CENTS });
    });
  },
);
