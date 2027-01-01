import type { APIRequestContext } from "@playwright/test";

export class CustomersApi {
  constructor(private readonly request: APIRequestContext) {}

  create(customer: { name: string; mobile: string; preferredLanguage: "fi" | "en" }) {
    return this.request.post("/api/admin/customers", { data: customer });
  }
}
