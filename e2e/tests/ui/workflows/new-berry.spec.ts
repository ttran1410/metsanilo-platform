import { season } from "@data/orderBuilder";
import { shopDay } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-13] A new berry, from the first save to the last order",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, manager, managerApi }) => {
    test.slow();
    const { page, reservePage } = customer;
    const { productPage } = manager;
    const { orderDetailPage } = staff;
    const run = crypto.randomUUID().slice(0, 8);
    const digits = String(parseInt(run, 16) % 1_000_000).padStart(6, "0");
    const lingonberry = `Lingonberry ${run}`;
    const anna = { name: `Anna ${run}`, mobile: `+358401${digits}` };
    const matti = { name: `Matti ${run}`, mobile: `+358402${digits}` };
    const reserve = async (person: typeof anna, price: string) => {
      await reservePage.goto();
      await reservePage.fillIn(lingonberry, person);
      await expect(page.locator("form")).toContainText(price);
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
    };
    const priceOf = async (name: string) => (await managerApi.orders.search(name))[0]?.itemSubtotalCents;

    await test.step("The manager adds lingonberry with one size: 10 L for 60 €. Customers cannot reserve it yet", async () => {
      await productPage.addBerry({
        nameFi: `Puolukka ${run}`,
        nameEn: lingonberry,
        size: { nameFi: "10 litraa", nameEn: "10 litres", litres: "10", price: "60" },
      });
      await reservePage.goto();
      // The shop already names it, as "Unavailable".
      await expect(reservePage.berry(lingonberry)).toBeDisabled();
    });

    await test.step("The manager plans its harvest and 40 L for a day. Now it is in the shop", async () => {
      await productPage.planHarvest(season.nameEn, shopDay(7), "40");
      await expect(productPage.savedMessage(`${lingonberry} is planned in ${season.nameEn}`)).toBeVisible();
      await reservePage.goto();
      await expect(reservePage.berry(lingonberry)).toBeEnabled();
      expect(await reservePage.daysFor(lingonberry)).toEqual([shopDay(7)]);
    });

    await test.step("Anna reserves 10 L for 60 €", async () => {
      await reserve(anna, "€60");
    });

    await test.step("The manager changes the price to 65 €. Anna still pays 60 €. Matti reserves and pays 65 €", async () => {
      await productPage.changePrice("10 litres", "65");
      await expect(productPage.savedMessage("10 litres saved")).toBeVisible();
      expect(await priceOf(anna.name)).toBe(6000);
      await reserve(matti, "€65");
      expect(await priceOf(matti.name)).toBe(6500);
    });

    await test.step("The manager archives the berry. It leaves the shop, but Anna and Matti still get their berries", async () => {
      await productPage.archive();
      await expect(productPage.savedMessage(`${lingonberry} archived`)).toBeVisible();
      await reservePage.goto();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(reservePage.berry(lingonberry)).toHaveCount(0);
      for (const [name, total] of [
        [anna.name, "60 €"],
        [matti.name, "65 €"],
      ] as const) {
        await orderDetailPage.openNewOrderOf(name);
        await orderDetailPage.confirmAfterContact("Phone");
        await orderDetailPage.takeStep("Start picking");
        await orderDetailPage.takeStep("Mark ready");
        await orderDetailPage.takeCashAnd("Hand over", total);
        await expect(orderDetailPage.savedMessage("Handed over")).toBeVisible();
      }
    });
  },
);
