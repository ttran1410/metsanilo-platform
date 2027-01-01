import { startOwnShop } from "@environment/own-shop";
import { test as shopTest } from "./shopTest";

/** As `shopTest`, in a shop without any berry or order, which only this test uses. */
export const test = shopTest.extend({
  // Playwright reads the names in the brackets, so they stay although nothing is needed.
  baseURL: async ({}, use, testInfo) => {
    const shop = await startOwnShop(`own-shop-${testInfo.testId}`);
    await use(shop.url);
    await shop.stop();
  },
});
export { expect } from "@playwright/test";
