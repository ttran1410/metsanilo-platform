import { readData } from "@api/readData";
import { orderSchema } from "@api/schemas";
import { onPhone } from "@data/screens";
import { expect, test } from "@fixtures/shopTest";

test.describe("The order list beside the preview", { tag: ["@ui", "@layout"] }, () => {
  test("shows who each order is for in windows where the preview takes room", async ({
    page,
    orderBuilder,
    managerApi,
  }) => {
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

    await page.goto(`/admin/orders?view=ALL&q=${order.publicReference}&open=${order.id}`);
    const name = page.getByRole("table").getByText("Matti Virtanen", { exact: true });

    // 1,150 and 1,240 px: where the Berries column could come back too early.
    for (const width of [1100, 1150, 1240, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(name).toBeVisible();
      // Nothing is cut off. Before #938 one letter was left at 1,100 px.
      const cutOff = () => name.evaluate((cell) => cell.scrollWidth - cell.clientWidth);
      await expect.poll(cutOff, { message: `${width} px` }).toBeLessThanOrEqual(0);
    }
  });
});
