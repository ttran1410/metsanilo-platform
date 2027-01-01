import { expect, test } from "@fixtures/shopTest";

test(
  "[RES-01] The price changed while the page was open: no order is made, and the customer sees both prices",
  { tag: ["@ui", "@money"] },
  async ({ customer: { reservePage }, orderBuilder, managerApi }) => {
    const berry = await orderBuilder.berryForSale();
    await reservePage.goto();
    await reservePage.fillIn(berry.name, { name: `Aino ${berry.run}`, mobile: berry.mobile });
    await expect(managerApi.catalog.setPrice(berry.packageId, 4000)).resolves.toBeOK();

    await reservePage.send();

    await expect(reservePage.alert).toContainText("The berries now cost €40.00");
    await expect(reservePage.alert).toContainText("The price was €35.00");
    expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(0);

    // The customer has seen the new price, so the next press is a yes to it.
    await reservePage.send();
    await expect(reservePage.sent).toBeVisible();
    expect(await managerApi.catalog.reservedMl(berry.productId, berry.day)).toBe(5000);
  },
);
