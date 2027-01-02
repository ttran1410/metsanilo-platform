import type { APIRequestContext } from "@playwright/test";

export class PickersApi {
  constructor(private readonly request: APIRequestContext) {}

  /** What the shop usually pays for one litre of a berry that has no price yet. */
  setUsualPrice(productId: string, prices: { cleanCents: number; needsCleaningCents: number }) {
    return this.request.put(`/api/admin/picker-prices/${productId}`, {
      data: { ...prices, expectedVersion: 0 },
    });
  }
}
