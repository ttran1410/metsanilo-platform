import type { APIRequestContext } from "@playwright/test";
import { CatalogApi } from "./catalogApi";
import { OrdersApi } from "./ordersApi";
import { UsersApi } from "./usersApi";

/** Everything one person can ask the shop, with that person's sign-in. */
export class ShopApi {
  readonly orders: OrdersApi;
  readonly catalog: CatalogApi;
  readonly users: UsersApi;

  constructor(request: APIRequestContext) {
    this.orders = new OrdersApi(request);
    this.catalog = new CatalogApi(request);
    this.users = new UsersApi(request);
  }
}
