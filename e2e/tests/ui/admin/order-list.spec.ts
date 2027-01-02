import { readData } from "@api/readData";
import { orderSchema } from "@api/schemas";
import { onPhone } from "@data/screens";
import { expect, test } from "@fixtures/shopTest";

test.describe("The order list beside the preview", { tag: ["@ui", "@layout"] }, () => {
  test("shows who each order is for in a 1,100 px window", async ({ page, orderBuilder, managerApi }) => {
    test.skip(onPhone(page), "A phone shows no list beside the preview.");
    const { day, productId, packageId, run } = await orderBuilder.berryForSale();
    const order = await readData(
      await managerApi.orders.createByPhone({
        productId,
        packageId,
        quantity: 1,
        fulfillmentDate: day,
        fulfillmentMethod: "PICKUP",
        customerName: "Matti Virtanen",
        email: `qa-${run}@example.com`,
        status: "CONFIRMED",
        source: "PHONE",
      }),
      orderSchema,
      201,
    );

    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(`/admin/orders?view=ALL&q=${order.publicReference}&open=${order.id}`);

    const name = page.getByRole("table").getByText("Matti Virtanen", { exact: true });
    await expect(name).toBeVisible();
    // Nothing is cut off. Before #938 one letter was left.
    await expect
      .poll(() => name.evaluate((cell) => cell.scrollWidth - cell.clientWidth))
      .toBeLessThanOrEqual(0);
  });
});
