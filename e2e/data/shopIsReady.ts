import type { ShopApi } from "@api/shopApi";
import { readData } from "@api/readData";
import { paymentMethodsSchema, seasonListSchema, settingsSchema } from "@api/schemas";
import { expect, test } from "@fixtures/shopTest";
import { OrderBuilder, season } from "./orderBuilder";

/**
 * What every workflow needs before it starts. `npm run examples` prints these steps once, above the workflows.
 * Each step makes or checks what it says.
 */
export async function shopIsReady(managerApi: ShopApi, { nextDayToo = false, tenLitresToo = false } = {}) {
  return test.step("The shop is ready", async () => {
    await test.step("The web shop takes orders, today too, and customers get their private link", async () => {
      expect(await readData(await managerApi.settings.read(), settingsSchema)).toMatchObject({
        active: true,
        sameDayCutoffEnabled: false,
        orderPageVisible: true,
        reviewsVisible: true,
      });
    });
    await test.step("Cash is a way to pay", async () => {
      const methods = await readData(await managerApi.settings.paymentMethods(), paymentMethodsSchema);
      expect(methods).toContainEqual(expect.objectContaining({ method: "CASH", enabled: true }));
    });
    await test.step("The season is open", async () => {
      const seasons = await readData(await managerApi.catalog.seasons(), seasonListSchema);
      expect(seasons).toContainEqual(expect.objectContaining({ nameEn: season.nameEn, status: "ACTIVE" }));
    });
    return test.step("A berry is for sale: 5 L for 35 €, its harvest is open, and today has 20 L", () =>
      new OrderBuilder(managerApi).berryForSale({ inDays: 0, nextDayToo, tenLitresToo }));
  });
}
