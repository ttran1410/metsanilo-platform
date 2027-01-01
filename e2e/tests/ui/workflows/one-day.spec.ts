import { readData } from "@api/readData";
import { orderSchema } from "@api/schemas";
import { shopIsReady } from "@data/shopIsReady";
import { onPhone } from "@data/screens";
import { expect, test } from "@fixtures/ownShopTest";

test(
  "[E2E-09] One day in the shop",
  { tag: ["@ui", "@workflow", "@money"] },
  async ({ staff, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { dayBoardPage, dashboardPage } = staff;
    const anna = `Anna ${berry.run}`;
    const matti = `Matti ${berry.run}`;
    const order = async (customerName: string, more: object) =>
      readData(
        await managerApi.orders.createByPhone({
          productId: berry.productId,
          packageId: berry.packageId,
          quantity: 1,
          fulfillmentDate: berry.day,
          fulfillmentMethod: "PICKUP",
          customerName,
          status: "CONFIRMED",
          source: "PHONE",
          ...more,
        }),
        orderSchema,
        201,
      );

    const [pickup, delivery] =
      await test.step("Anna's pickup and Matti's delivery are both for today and confirmed, 5 L each, 35 € each. Matti's delivery fee is 9 €", async () => [
        await order(anna, { mobile: berry.mobile }),
        await order(matti, {
          email: `matti-${berry.run}@example.com`,
          fulfillmentMethod: "DELIVERY",
          streetAddress: "Testikatu 2",
          postalCode: "28100",
          city: "Pori",
          deliveryFeeCents: 900,
        }),
      ]);

    await test.step("Staff open Packing: 10 L still to pick, and both orders are there", async () => {
      await dayBoardPage.goto("Packing");
      const cards = await dayBoardPage.cardsIn("Confirmed");
      await expect(cards).toHaveCount(2);
      for (const name of [anna, matti]) await expect(cards.filter({ hasText: name })).toBeVisible();
      await expect(
        dayBoardPage.leftToPick(onPhone(dayBoardPage.page) ? "2 orders, 10 L" : `${berry.name} 10 L`),
      ).toBeVisible();
    });

    await test.step("Staff start picking both orders, then mark them ready: nothing is left to pick", async () => {
      for (const [step, button] of [
        ["Confirmed", "Start picking"],
        ["Picking", "Mark ready"],
      ] as const)
        for (const name of [anna, matti]) {
          const card = (await dayBoardPage.cardsIn(step)).filter({ hasText: name });
          await dayBoardPage.press(card, button);
          await expect(card).toBeHidden();
        }
      await expect(await dayBoardPage.cardsIn("Ready")).toHaveCount(2);
      for (const step of ["Picking", "Confirmed"] as const)
        await expect(await dayBoardPage.cardsIn(step)).toHaveCount(0);
      await expect(
        dayBoardPage.leftToPick(
          onPhone(dayBoardPage.page) ? "Nothing waits to be picked" : "Everything is picked",
        ),
      ).toBeVisible();
    });

    await test.step("Anna comes. Staff find her at the pickup desk by the last numbers of her phone", async () => {
      await dayBoardPage.goto("Pickup desk");
      await dayBoardPage.findPickup("no such number");
      await expect(dayBoardPage.orderOf(anna)).toBeHidden();
      await dayBoardPage.findPickup(berry.mobile.slice(-4));
      await expect(dayBoardPage.orderOf(anna)).toBeVisible();
    });

    await test.step("She pays 35 € in cash and gets her berries: her order leaves the list", async () => {
      await dayBoardPage.orderOf(anna).getByRole("button").click();
      await dayBoardPage.takeCash("Take 35 € and hand over");
      await expect(dayBoardPage.savedMessage("35 € recorded. Handed over.")).toBeVisible();
      await expect(dayBoardPage.orderOf(anna)).toBeHidden();
      expect(await managerApi.orders.detail(pickup.id)).toMatchObject({
        order: { status: "PICKED_UP" },
        payments: [{ method: "CASH" }],
        paymentSummary: { status: "PAID", paidCents: 3500 },
      });
    });

    await test.step("Staff send Matti's order out: it is under Deliveries, on its way", async () => {
      await dayBoardPage.goto("Deliveries");
      await dayBoardPage.sendOut(dayBoardPage.orderOf(matti));
      await expect(dayBoardPage.orderOf(matti)).toContainText("On its way");
    });

    await test.step("Matti pays 44 € at the door: his order is delivered", async () => {
      await dayBoardPage.press(dayBoardPage.orderOf(matti), "Mark delivered");
      await dayBoardPage.takeCash("Take 44 € and mark delivered");
      await expect(dayBoardPage.savedMessage("44 € recorded. Delivered.")).toBeVisible();
      await expect(dayBoardPage.orderOf(matti)).toBeHidden();
      expect(await managerApi.orders.detail(delivery.id)).toMatchObject({
        order: { status: "DELIVERED" },
        payments: [{ method: "CASH" }],
        paymentSummary: { status: "PAID", paidCents: 4400 },
      });
    });

    await test.step("The dashboard says that everything is handled, with 79 € collected and nothing left to collect", async () => {
      await dashboardPage.goto();
      await expect(dashboardPage.everythingIsHandled).toBeVisible();
      await expect(dashboardPage.money).toContainText(/Collected\s*79\s€/);
      await expect(dashboardPage.money).toContainText(
        onPhone(dayBoardPage.page) ? /Still to collect\s*0\s€/ : /today\s*0\s€\s*still to collect/,
      );
    });
  },
);
