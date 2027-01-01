import type { APIRequestContext } from "@playwright/test";
import { readData } from "./readData";
import { daysSchema, seasonDetailSchema, seasonListSchema } from "./schemas";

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

  /** The season with this English name, and its berries. */
  async seasonCalled(nameEn: string) {
    const seasons = await readData(await this.seasons(), seasonListSchema);
    const { id } = seasons.find((season) => season.nameEn === nameEn)!;
    return readData(await this.request.get(`/api/admin/seasons/${id}`), seasonDetailSchema);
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

  /** How much of the berry is for sale on that day, and how much of it customers have reserved. */
  async litresOf(productId: string, day: string) {
    const { rows } = await readData(
      await this.request.get("/api/admin/availability", { params: { startDate: day, days: 1 } }),
      daysSchema,
    );
    return rows.find(({ availability }) => availability.productId === productId)?.availability;
  }

  async reservedMl(productId: string, day: string) {
    return (await this.litresOf(productId, day))?.reservedMl;
  }

  /** Changes how much of the berry is for sale on that day. */
  async setCapacity(productId: string, day: string, capacityMl: number) {
    const { id, version } = (await this.litresOf(productId, day))!;
    return this.request.put(`/api/admin/availability/${id}`, {
      data: { operation: "CAPACITY", capacityMl, expectedVersion: version },
    });
  }

  setPrice(packageId: string, priceCents: number) {
    return this.request.patch(`/api/admin/packages/${packageId}`, {
      data: { action: "update", package: { priceCents } },
    });
  }
}
