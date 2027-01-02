import type { APIRequestContext } from "@playwright/test";
import { CatalogApi } from "./catalogApi";
import { CustomersApi } from "./customersApi";
import { OrdersApi } from "./ordersApi";
import { PickersApi } from "./pickersApi";
import { ReportsApi } from "./reportsApi";
import { SettingsApi } from "./settingsApi";
import { UsersApi } from "./usersApi";

/** Everything one person can ask the shop, with that person's sign-in. */
export class ShopApi {
  readonly orders: OrdersApi;
  readonly catalog: CatalogApi;
  readonly customers: CustomersApi;
  readonly users: UsersApi;
  readonly pickers: PickersApi;
  readonly settings: SettingsApi;
  readonly reports: ReportsApi;

  constructor(request: APIRequestContext) {
    this.orders = new OrdersApi(request);
    this.catalog = new CatalogApi(request);
    this.customers = new CustomersApi(request);
    this.users = new UsersApi(request);
    this.pickers = new PickersApi(request);
    this.settings = new SettingsApi(request);
    this.reports = new ReportsApi(request);
  }
}
