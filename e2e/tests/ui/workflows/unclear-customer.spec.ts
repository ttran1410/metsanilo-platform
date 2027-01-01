import { readData } from "@api/readData";
import { customerSchema } from "@api/schemas";
import { shopIsReady } from "@data/shopIsReady";
import { expect, test } from "@fixtures/shopTest";

test(
  "[E2E-06] Liisa orders with her husband's phone number",
  { tag: ["@ui", "@workflow"] },
  async ({ customer, staff, managerApi }) => {
    test.slow();
    const berry = await shopIsReady(managerApi);
    const { page, reservePage } = customer;
    const { orderDetailPage, customerProfilePage } = staff;
    const liisa = { name: `Liisa ${berry.run}`, mobile: berry.mobile };
    const saved = async () => (await managerApi.orders.detail(orderDetailPage.orderId())).order;

    const pekka = await test.step("Pekka is a saved customer with a phone number", async () =>
      readData(
        await managerApi.customers.create({
          name: `Pekka ${berry.run}`,
          mobile: berry.mobile,
          preferredLanguage: "en",
        }),
        customerSchema,
      ));

    await test.step('Liisa reserves 5 L on the website with her own name and Pekka\'s number. She sees the normal "sent" page, and nothing about Pekka', async () => {
      await reservePage.goto();
      await reservePage.fillIn(berry.name, liisa);
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
      await expect(page.getByText("Pekka")).toHaveCount(0);
    });

    await test.step('Staff try to confirm. The shop first asks "Who is ordering?". The order stays New, and the 5 L stay reserved', async () => {
      await orderDetailPage.openNewOrderOf(liisa.name);
      await orderDetailPage.takeStep("Confirm");
      await expect(orderDetailPage.whoIsOrdering).toBeVisible();
      await expect(orderDetailPage.confirmDialog).toBeHidden();
      expect(await saved()).toMatchObject({ status: "NEW", customerId: null });
      expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(5000);
    });

    await test.step('Staff call and hear that they share the number. They choose that answer, and Pekka\'s profile now says "Also orders: Liisa"', async () => {
      await orderDetailPage.answerWhoIsOrdering("Liisa, they share the number");
      await expect(orderDetailPage.whoIsOrdering).toBeHidden();
      const orderId = orderDetailPage.orderId();
      await customerProfilePage.goto(pekka.id);
      await expect(customerProfilePage.fact("Also orders")).toHaveText(liisa.name);
      await orderDetailPage.goto(orderId);
    });

    await test.step("Staff confirm the order", async () => {
      await orderDetailPage.confirmAfterContact("Phone");
      await expect(orderDetailPage.savedMessage(/confirmed/i)).toBeVisible();
      expect(await saved()).toMatchObject({
        status: "CONFIRMED",
        customerId: pekka.id,
      });
    });

    await test.step("Liisa orders again with the same number. This time there is no question", async () => {
      await reservePage.goto();
      await reservePage.fillIn(berry.name, liisa);
      await reservePage.send();
      await expect(reservePage.sent).toBeVisible();
      await orderDetailPage.openNewOrderOf(liisa.name);
      await expect(orderDetailPage.whoIsOrdering).toBeHidden();
      expect(await saved()).toMatchObject({ status: "NEW", customerId: pekka.id });
      await orderDetailPage.confirmAfterContact("Phone");
      await expect.poll(async () => (await saved()).status).toBe("CONFIRMED");
    });
  },
);
