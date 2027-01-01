import type { APIRequestContext } from "@playwright/test";

export class SettingsApi {
  constructor(private readonly request: APIRequestContext) {}

  read() {
    return this.request.get("/api/admin/shop-settings");
  }

  paymentMethods() {
    return this.request.get("/api/admin/payment-methods");
  }

  update(settings: Record<string, boolean>) {
    return this.request.put("/api/admin/shop-settings", { data: settings });
  }

  /** Chooses a look that only staff who try it can see. Customers keep the live one. */
  chooseLookToTry(look: { lookKey: string; themeKey: string }) {
    return this.request.put("/api/admin/storefront-theme", { data: look });
  }
}
