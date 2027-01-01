import type { APIRequestContext } from "@playwright/test";
import { readData } from "./readData";
import { daysSchema } from "./schemas";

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

  createSeason(season: { nameFi: string; nameEn: string; startDate: string; endDate: string }) {
    return this.request.post("/api/admin/seasons", { data: { ...season, status: "ACTIVE" } });
  }

  seasons() {
    return this.request.get("/api/admin/seasons");
  }

  /** Opens a harvest of the berry in the season, with the same litres for sale on each of the days. */
  openHarvest(
    seasonId: string,
    harvest: { productId: string; startDate: string; endDate: string; days: string[]; capacityMl: number },
  ) {
    const { days, capacityMl, ...item } = harvest;
    return this.request.post(`/api/admin/seasons/${seasonId}/products`, {
      data: { items: [{ ...item, status: "ACTIVE", litres: { capacityMl, dates: days } }] },
    });
  }

  /** How much of the berry customers have reserved for that day. */
  async reservedMl(productId: string, day: string) {
    const { rows } = await readData(
      await this.request.get("/api/admin/availability", { params: { startDate: day, days: 1 } }),
      daysSchema,
    );
    return rows.find(({ availability }) => availability.productId === productId)?.availability.reservedMl;
  }

  setPrice(packageId: string, priceCents: number) {
    return this.request.patch(`/api/admin/packages/${packageId}`, {
      data: { action: "update", package: { priceCents } },
    });
  }
}
