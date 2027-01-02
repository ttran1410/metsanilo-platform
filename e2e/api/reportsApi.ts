import type { APIRequestContext } from "@playwright/test";

export class ReportsApi {
  constructor(private readonly request: APIRequestContext) {}

  /** The sales of one berry on one day. */
  sales(productId: string, day: string) {
    return this.request.get("/api/admin/reports/sales", { params: { productId, from: day, to: day } });
  }
}
