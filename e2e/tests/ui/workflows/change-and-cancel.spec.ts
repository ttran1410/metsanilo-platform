import { PRICE_CENTS } from "@data/orderBuilder";
import { shopIsReady } from "@data/shopIsReady";
import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-07] The customer changes her order, then she can't come",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi, { nextDayToo: true, tenLitresToo: true });
    const { page, reservePage, ownOrderPage } = customer;
    const { editOrderPage, orderDetailPage } = staff;
    const name = `Liisa ${berry.run}`;
    const tomorrow = shopDay(1);
    const dayOfMonth = (day: string) => Number(day.slice(8));
    const reservedMl = async () => ({
      today: await managerApi.catalog.reservedMl(berry.productId, berry.day),
      tomorrow: await managerApi.catalog.reservedMl(berry.productId, tomorrow),
    });
    // Kept from when staff open the order: on a phone the page goes back to the list after a cancellation.
    let orderId = "";
    const saved = async () => (await managerApi.orders.detail(orderId)).order;

    await test.step("10 L cost 70 €, and tomorrow has 20 L too", async () => {
      expect(await reservedMl()).toEqual({ today: 0, tomorrow: 0 });
    });

    await test.step("Liisa reserves 5 L for today on the website: 5 L of today are reserved", async () => {
      await reservePage.goto();
      await reservePage.fillIn(berry.name, { name, mobile: berry.mobile });
      await reservePage.chooseSizeAndDay("5 litres", dayOfMonth(berry.day));
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
      await reservePage.ownPageLink.click();
      await expect(ownOrderPage.heading("we have your reservation")).toBeVisible();
      expect(await reservedMl()).toEqual({ today: 5000, tomorrow: 0 });
    });

    await test.step("Staff call her and confirm the order", async () => {
      await orderDetailPage.openNewOrderOf(name);
      orderId = orderDetailPage.orderId();
      await orderDetailPage.confirmAfterContact("Phone");
      await expect(orderDetailPage.savedMessage("Order confirmed")).toBeVisible();
    });

    await test.step("She calls: 10 L please, and tomorrow. Staff change the order: 70 €, and today has its 20 L again", async () => {
      await editOrderPage.open();
      await editOrderPage.chooseSizeAndDay(
        "10 litres",
        new RegExp(`^(?!Today)\\S+ ${dayOfMonth(tomorrow)}\\b`),
      );
      await editOrderPage.save();
      expect(await saved()).toMatchObject({
        status: "CONFIRMED",
        fulfillmentDate: tomorrow,
        finalTotalCents: 2 * PRICE_CENTS,
      });
      expect(await reservedMl()).toEqual({ today: 0, tomorrow: 10_000 });
    });

    await test.step("Liisa opens her private link: it shows tomorrow, 10 L and 70 €", async () => {
      await page.reload();
      const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
      for (const text of [day.format(new Date(tomorrow)), "10 l bucket", "€70"])
        await expect(ownOrderPage.reservation).toContainText(text);
    });

    await test.step('She presses "I can\'t come": her page says that she asked, and the 10 L stay reserved', async () => {
      await ownOrderPage.askToCancel();
      await expect(page.getByText("You asked to cancel")).toBeVisible();
      expect(await saved()).toMatchObject({ status: "CONFIRMED" });
      expect(await reservedMl()).toEqual({ today: 0, tomorrow: 10_000 });
    });

    await test.step("Staff see that she can't come and cancel the order: tomorrow has its 20 L again", async () => {
      await orderDetailPage.goto(orderId);
      await expect(orderDetailPage.customerCannotCome("Liisa")).toBeVisible();
      await orderDetailPage.cancel();
      await expect(orderDetailPage.savedMessage("cancelled")).toBeVisible();
      expect(await saved()).toMatchObject({ status: "CANCELLED_BY_CUSTOMER" });
      expect(await reservedMl()).toEqual({ today: 0, tomorrow: 0 });
    });

    await test.step("Her page says that the reservation is cancelled", async () => {
      await page.reload();
      await expect(ownOrderPage.heading("Your reservation is cancelled")).toBeVisible();
    });
  },
);
