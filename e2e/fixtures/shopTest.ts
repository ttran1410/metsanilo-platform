import { test as base, type APIRequestContext, type Page } from "@playwright/test";
import { ShopApi } from "@api/shopApi";
import { OrderBuilder } from "@data/orderBuilder";
import type { Person } from "@data/people";
import { sessionFile } from "@environment/settings";
import { CustomerProfilePage } from "@pages/admin/customerProfilePage";
import { DashboardPage } from "@pages/admin/dashboardPage";
import { DayBoardPage } from "@pages/admin/dayBoardPage";
import { EditOrderPage } from "@pages/admin/editOrderPage";
import { NewOrderPage } from "@pages/admin/newOrderPage";
import { OrderDetailPage } from "@pages/admin/orderDetailPage";
import { ProductPage } from "@pages/admin/productPage";
import { ReviewsPage } from "@pages/admin/reviewsPage";
import { SeasonsPage } from "@pages/admin/seasonsPage";
import { WaitingListPage } from "@pages/admin/waitingListPage";
import { NewLookReservePage } from "@pages/shop/newLookReservePage";
import { OwnOrderPage } from "@pages/shop/ownOrderPage";
import { ReservePage } from "@pages/shop/reservePage";

interface ShopFixtures {
  managerApi: ShopApi;
  staffApi: ShopApi;
  contentApi: ShopApi;
  /** Nobody is signed in. */
  guestApi: ShopApi;
  /** Makes orders as the manager. */
  orderBuilder: OrderBuilder;
  orderDetailPage: OrderDetailPage;
  /** One browser per person, for a flow that goes from one person to the next. */
  customer: { page: Page; reservePage: ReservePage; ownOrderPage: OwnOrderPage };
  /** Another customer, in the look that customers get next. Only people who may try a look see it, so this browser has such a sign-in. */
  newLookCustomer: { page: Page; reservePage: NewLookReservePage };
  staff: {
    newOrderPage: NewOrderPage;
    editOrderPage: EditOrderPage;
    orderDetailPage: OrderDetailPage;
    customerProfilePage: CustomerProfilePage;
    dashboardPage: DashboardPage;
    dayBoardPage: DayBoardPage;
    waitingListPage: WaitingListPage;
  };
  manager: {
    orderDetailPage: OrderDetailPage;
    seasonsPage: SeasonsPage;
    productPage: ProductPage;
    customerProfilePage: CustomerProfilePage;
  };
  content: { reviewsPage: ReviewsPage };
}

export const test = base.extend<
  ShopFixtures & {
    openApi: (person?: Person) => Promise<ShopApi>;
    openBrowser: (person?: Person) => Promise<Page>;
  }
>({
  openApi: async ({ playwright, baseURL }, use) => {
    const opened: APIRequestContext[] = [];
    await use(async (person) => {
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { origin: baseURL! },
        // Without a person: an explicitly empty sign-in, never one from the project's settings.
        storageState: person ? sessionFile(person) : { cookies: [], origins: [] },
      });
      opened.push(context);
      return new ShopApi(context);
    });
    await Promise.all(opened.map((context) => context.dispose()));
  },
  openBrowser: async ({ browser }, use) => {
    const opened: Page[] = [];
    await use(async (person) => {
      // The size and the other settings of the project stay; only the sign-in changes.
      const storageState = person ? sessionFile(person) : { cookies: [], origins: [] };
      const page = await (await browser.newContext({ storageState })).newPage();
      opened.push(page);
      return page;
    });
    await Promise.all(opened.map((page) => page.context().close()));
  },
  managerApi: async ({ openApi }, use) => use(await openApi("manager")),
  staffApi: async ({ openApi }, use) => use(await openApi("staff")),
  contentApi: async ({ openApi }, use) => use(await openApi("content")),
  guestApi: async ({ openApi }, use) => use(await openApi()),
  orderBuilder: async ({ managerApi }, use) => use(new OrderBuilder(managerApi)),
  orderDetailPage: async ({ page }, use) => use(new OrderDetailPage(page)),
  customer: async ({ openBrowser }, use) => {
    const page = await openBrowser();
    await use({ page, reservePage: new ReservePage(page), ownOrderPage: new OwnOrderPage(page) });
  },
  newLookCustomer: async ({ openBrowser }, use) => {
    const page = await openBrowser("manager");
    await use({ page, reservePage: new NewLookReservePage(page) });
  },
  staff: async ({ openBrowser }, use) => {
    const page = await openBrowser("staff");
    await use({
      newOrderPage: new NewOrderPage(page),
      editOrderPage: new EditOrderPage(page),
      orderDetailPage: new OrderDetailPage(page),
      customerProfilePage: new CustomerProfilePage(page),
      dashboardPage: new DashboardPage(page),
      dayBoardPage: new DayBoardPage(page),
      waitingListPage: new WaitingListPage(page),
    });
  },
  manager: async ({ openBrowser }, use) => {
    const page = await openBrowser("manager");
    await use({
      orderDetailPage: new OrderDetailPage(page),
      seasonsPage: new SeasonsPage(page),
      productPage: new ProductPage(page),
      customerProfilePage: new CustomerProfilePage(page),
    });
  },
  content: async ({ openBrowser }, use) =>
    use({ reviewsPage: new ReviewsPage(await openBrowser("content")) }),
});

export { expect } from "@playwright/test";
