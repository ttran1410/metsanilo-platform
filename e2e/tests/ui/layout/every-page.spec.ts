import type { Page } from "@playwright/test";
import { readData } from "@api/readData";
import { orderLinkSchema } from "@api/schemas";
import { baseURL, sessionFile } from "@environment/settings";
import { expect, test } from "@fixtures/shopTest";
import { expectToFit } from "@helpers/expectToFit";

const shopPages = ["", "/reserve", "/how-it-works", "/about", "/reviews", "/become-a-picker"];

test.describe("Every page without a sign-in fits the screen", { tag: ["@ui", "@layout"] }, () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const path of [
    ...shopPages.flatMap((page) => [`/fi${page}`, `/en${page}`]),
    "/fi/tietosuoja",
    "/fi/evasteet",
    "/en/privacy",
    "/en/cookies",
    "/admin/login",
  ]) {
    test(path, async ({ page }) => expectToFit(page, path));
  }

  test("the private page of an order", async ({ page, orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();
    const { link } = await readData(await managerApi.orders.makeLink(order.id), orderLinkSchema);
    await expectToFit(page, link.path);
  });
});

/** Only there while the page is really drawn in the look that staff try. The word "sato" alone is Finnish for harvest. */
const tryingBar = (page: Page) =>
  page.getByRole("complementary", { name: /^(Ulkoasun kokeilu|Trying a look)$/ });

test.describe("Every page of the look Sato fits the screen", { tag: ["@ui", "@layout"] }, () => {
  test.beforeEach(({ context }) =>
    context.addCookies([{ name: "metsanilo-try-look", value: "1", url: baseURL }]),
  );

  for (const path of [...shopPages.map((page) => `/fi${page}`), "/fi/reviews/write"]) {
    test(path, async ({ page }) => {
      await expectToFit(page, path);
      await expect(tryingBar(page)).toContainText("Sato");
    });
  }

  test("the private page of an order", async ({ page, orderBuilder, managerApi }) => {
    const order = await orderBuilder.create();
    const { link } = await readData(await managerApi.orders.makeLink(order.id), orderLinkSchema);
    await expectToFit(page, link.path);
    await expect(tryingBar(page)).toContainText("Sato");
  });
});

test.describe("Every page of the admin fits the screen", { tag: ["@ui", "@layout"] }, () => {
  test.use({ storageState: sessionFile("admin") });
  for (const path of [
    "/admin",
    "/admin/orders",
    "/admin/manual-orders",
    "/admin/manual-orders/past",
    "/admin/availability",
    "/admin/seasons",
    "/admin/products",
    "/admin/media",
    "/admin/customers",
    "/admin/waiting-list",
    "/admin/inbox",
    "/admin/inbox/bot-answers",
    "/admin/pickers",
    "/admin/pickers/trips",
    "/admin/pickers/to-pay",
    "/admin/reviews",
    "/admin/reports",
    "/admin/notifications",
    "/admin/audit",
    "/admin/users",
    "/admin/settings",
    "/admin/theme",
    "/admin/profile",
    "/admin/change-password",
    "/admin/seasons/reconciliation",
  ]) {
    test(path, async ({ page }) => expectToFit(page, path));
  }

  test("an order, its berry and its customer", async ({ page, orderBuilder }) => {
    const { id, productId, customerId } = await orderBuilder.create({ delivery: { feeCents: null } });
    for (const path of [
      `/admin/orders/${id}`,
      `/admin/orders/${id}/edit`,
      `/admin/products/${productId}`,
      `/admin/customers/${customerId}`,
    ])
      await expectToFit(page, path);
  });
});
