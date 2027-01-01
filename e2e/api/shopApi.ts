import type { APIRequestContext } from "@playwright/test";
import { CatalogApi } from "./catalogApi";
import { CustomersApi } from "./customersApi";
import { OrdersApi } from "./ordersApi";
import { SettingsApi } from "./settingsApi";
import { UsersApi } from "./usersApi";

/** Everything one person can ask the shop, with that person's sign-in. */
export class ShopApi {
  readonly orders: OrdersApi;
  readonly catalog: CatalogApi;
  readonly customers: CustomersApi;
  readonly users: UsersApi;
  readonly settings: SettingsApi;

  constructor(request: APIRequestContext) {
    this.orders = new OrdersApi(request);
    this.catalog = new CatalogApi(request);
    this.customers = new CustomersApi(request);
    this.users = new UsersApi(request);
    this.settings = new SettingsApi(request);
  }
}
