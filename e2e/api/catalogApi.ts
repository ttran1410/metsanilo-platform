import type { APIRequestContext } from "@playwright/test";

export class CatalogApi {
  constructor(private readonly request: APIRequestContext) {}

  createProduct(product: {
    nameFi: string;
    nameEn: string;
    availableFrom: string;
    availableThrough: string;
    packages: { labelFi: string; labelEn: string; volumeMl: number; priceCents: number }[];
  }) {
    return this.request.post("/api/admin/products", { data: product });
  }

  /** Opens one day that has no plan yet. */
  openDay(productId: string, day: string, capacityMl: number) {
    return this.request.post("/api/admin/availability/plan", {
      data: {
        productId,
        frequency: "DAY",
        startDate: day,
        endDate: day,
        capacityMl,
        expectedRows: [{ date: day, availabilityId: null, version: null }],
      },
    });
  }
}
