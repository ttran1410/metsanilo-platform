import { test as base, type APIRequestContext } from "@playwright/test";
import { ShopApi } from "@api/shopApi";
import { OrderBuilder } from "@data/orderBuilder";
import type { Person } from "@data/people";
import { baseURL, sessionFile } from "@environment/settings";
import { OrderDetailPage } from "@pages/admin/orderDetailPage";

interface ShopFixtures {
  managerApi: ShopApi;
  staffApi: ShopApi;
  contentApi: ShopApi;
  /** Nobody is signed in. */
  guestApi: ShopApi;
  /** Makes orders as the manager. */
  orderBuilder: OrderBuilder;
  orderDetailPage: OrderDetailPage;
}

export const test = base.extend<ShopFixtures & { openApi: (person?: Person) => Promise<ShopApi> }>({
  openApi: async ({ playwright }, use) => {
    const opened: APIRequestContext[] = [];
    await use(async (person) => {
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { origin: baseURL },
        // Without a person: an explicitly empty sign-in, never one from the project's settings.
        storageState: person ? sessionFile(person) : { cookies: [], origins: [] },
      });
      opened.push(context);
      return new ShopApi(context);
    });
    await Promise.all(opened.map((context) => context.dispose()));
  },
  managerApi: async ({ openApi }, use) => use(await openApi("manager")),
  staffApi: async ({ openApi }, use) => use(await openApi("staff")),
  contentApi: async ({ openApi }, use) => use(await openApi("content")),
  guestApi: async ({ openApi }, use) => use(await openApi()),
  orderBuilder: async ({ managerApi }, use) => use(new OrderBuilder(managerApi)),
  orderDetailPage: async ({ page }, use) => use(new OrderDetailPage(page)),
});

export { expect } from "@playwright/test";
