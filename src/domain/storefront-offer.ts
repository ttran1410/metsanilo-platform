/**
 * What the shop offers now, as the shop pages and the chat tell it: the berries, their sizes and prices, and whether a
 * day is free, has too few litres, is full or closed. Pure, so a look in the browser can use it too.
 */
import { suggestedFulfillmentDate } from "@/lib/calendar-date";
import type { Locale } from "@/lib/format";
import type { getPublicCatalog } from "./availability";

/** What every look shows and offers of the berries: the products of a page, and what can be ordered of them. */
export type PublicProduct = {
  id: string;
  name: string;
  description: string;
  availableFrom?: string;
  availableThrough?: string;
  /** The harvest a customer can wait in without a day. Missing while the list is off or the shop paused, and when no harvest goes on or comes (#1209). */
  newDays?: { window: string; /** The harvest has not started. */ coming: boolean };
  /** Staff paused its harvest. Their reason stays with them (#1463). */
  harvestPaused?: boolean;
  media: Array<{ id: string; url: string; alt: string; isPrimary: boolean }>;
  packages: Array<{ id: string; label: string; volumeMl: number; priceCents: number; isDefault?: boolean; sortOrder?: number }>;
  /** `soldOut`: marked sold out or nothing left. `markedSoldOut`: staff marked it, so nobody can wait for it either (#1196). */
  dates: Array<{ date: string; remainingMl: number; acceptsOrders: boolean; soldOut: boolean; markedSoldOut?: boolean }>;
};

/** `seasonEnded`: staff completed or archived the last harvest, maybe before its last day (#784). */
export type HomeProduct = PublicProduct & { seasonEnded?: boolean; /** Off: only staff take orders for it, so its card asks customers to get in touch (#745). */ reservable: boolean };

type Catalog = NonNullable<Awaited<ReturnType<typeof getPublicCatalog>>>;
type CatalogRow = Catalog["rows"][number];

function publicProducts<Extra extends object>(data: Catalog, locale: Locale, shown: (product: CatalogRow["product"]) => boolean, extra: (product: CatalogRow["product"]) => Extra) {
  const fi = locale === "fi";
  const products = new Map<string, PublicProduct & Extra>();
  for (const row of data.rows) {
    if (!shown(row.product)) continue;
    let product = products.get(row.product.id);
    if (!product) {
      const newDays = data.newDayWindows[row.product.id];
      product = {
        id: row.product.id,
        name: fi ? row.product.nameFi : row.product.nameEn,
        description: fi ? row.product.descriptionFi : row.product.descriptionEn,
        ...(newDays && { newDays: { window: newDays.key, coming: data.today < newDays.startDate } }),
        harvestPaused: data.pausedProducts.has(row.product.id),
        media: data.media.filter((image) => image.productId === row.product.id).map((image) => ({ id: image.id, url: image.url, alt: fi ? image.altFi : image.altEn, isPrimary: image.isPrimary })),
        packages: [],
        dates: [],
        ...extra(row.product),
      };
      products.set(row.product.id, product);
    }
    if (!product.packages.some((item) => item.id === row.package.id)) {
      product.packages.push({
        id: row.package.id,
        label: fi ? row.package.labelFi : row.package.labelEn,
        volumeMl: row.package.volumeMl,
        priceCents: row.package.priceCents,
        isDefault: row.package.isDefault,
        sortOrder: row.package.sortOrder,
      });
    }
    const day = row.availability;
    if (day && !product.dates.some((item) => item.date === day.businessDate)) {
      product.dates.push({
        date: day.businessDate,
        remainingMl: day.capacityMl - day.reservedMl,
        acceptsOrders: day.acceptsOrders,
        soldOut: day.manualSoldOut || day.capacityMl === day.reservedMl,
        markedSoldOut: day.manualSoldOut,
      });
    }
  }
  // A full harvest that is sold in advance has its start day already: the wish is for new days (#1475).
  for (const product of products.values()) if (product.newDays && isFull(product)) product.newDays.coming = false;
  return [...products.values()];
}

const saleFacts = (data: Catalog) => (product: CatalogRow["product"]) => ({
  // After the shared-seasons cutover the labels follow the current or next orderable harvest window (#483).
  availableFrom: data.saleWindows ? data.saleWindows[product.id]?.startDate : product.availableFrom,
  availableThrough: data.saleWindows ? data.saleWindows[product.id]?.endDate : product.availableThrough,
  seasonEnded: data.saleWindows?.[product.id]?.ended,
  reservable: product.showOnReserve,
});

export const homeProducts = (data: Catalog, locale: Locale): HomeProduct[] => publicProducts(data, locale, (product) => product.showOnHomepage, saleFacts(data));

/** Every berry that the home or the reservation page lists, as the home page tells it. The chat answers about these. */
export const listedProducts = (data: Catalog, locale: Locale): HomeProduct[] => publicProducts(data, locale, () => true, saleFacts(data));

export const reserveProducts = (data: Catalog, locale: Locale): PublicProduct[] => publicProducts(data, locale, (product) => product.showOnReserve, () => ({}));

const isOpen = (day: PublicProduct["dates"][number]) => day.acceptsOrders && !day.soldOut;

/** The days that have room for `volumeMl`. */
export const orderableDays = (product: PublicProduct, volumeMl: number) => product.dates.filter((day) => isOpen(day) && day.remainingMl >= volumeMl);

export const canOrderVolume = (product: PublicProduct, volumeMl: number) => orderableDays(product, volumeMl).length > 0;

/** Open, and at least the smallest package on sale fits: otherwise the day is no offer (#746). */
const hasOffer = (product: PublicProduct, day: PublicProduct["dates"][number]) => isOpen(day) && product.packages.some((item) => item.volumeMl <= day.remainingMl);

export const canOrderProduct = (product: PublicProduct) => product.dates.some((day) => hasOffer(product, day));

/** "Reservations paused" for this berry only. Another harvest of it can still sell days (#1463). */
export const isHarvestPaused = (product: PublicProduct) => !!product.harvestPaused && !canOrderProduct(product);

/** "Tell me when there are new days", only while no size of the berry fits any day (#1209). */
export const newDaysOffer = (product: PublicProduct) => canOrderProduct(product) ? undefined : product.newDays;

/** Its days are taken, and not only closed or missing: "Full" is true then. */
export const isFull = (product: PublicProduct) => !canOrderProduct(product) && product.dates.some((day) => day.acceptsOrders);

/** The same for one size: days take orders, and none has room for it. Without such a day there is nothing to be full (#1402). */
export const isSizeFull = (product: PublicProduct, volumeMl: number) => !canOrderVolume(product, volumeMl) && product.dates.some((day) => day.acceptsOrders);

export type AvailabilityStatus = "paused" | "upcoming" | "available" | "ask" | "batches_updating" | "season_ended";

/** The state of a product, or of one of its packages when `volumeMl` is given. `from` is the first day of a harvest that has not started yet, also of one sold in advance (#1449) or full already (#1475). */
export function availabilityStatus(product: HomeProduct, today: string, paused: boolean, volumeMl?: number): { status: AvailabilityStatus; from?: string } {
  if (paused || isHarvestPaused(product)) return { status: "paused" };
  const { availableFrom, availableThrough: through } = product;
  const from = availableFrom && today < availableFrom ? availableFrom : undefined;
  if (from && !canOrderProduct(product)) return { status: isFull(product) ? "batches_updating" : "upcoming", from };
  if (product.seasonEnded || (through && today > through)) return { status: "season_ended" };
  if (volumeMl === undefined ? canOrderProduct(product) : canOrderVolume(product, volumeMl)) return { status: product.reservable ? "available" : "ask", ...from && { from } };
  return { status: "batches_updating" };
}

/** The package with the lowest price per litre, of those that can be ordered. */
export function bestValuePackageId(product: PublicProduct) {
  const orderable = product.packages.filter((item) => canOrderVolume(product, item.volumeMl));
  return orderable.reduce((best, item) => !best || item.priceCents / item.volumeMl < best.priceCents / best.volumeMl ? item : best, orderable[0])?.id;
}

/** The litres of every berry that can be ordered on a day. */
const litresOn = (products: HomeProduct[], date: string) => products.reduce((total, product) => total + (product.dates.find((day) => day.date === date && hasOffer(product, day))?.remainingMl ?? 0), 0);

/** The day the shop suggests next, and the litres left on it over all berries. */
export function nextPickup(products: HomeProduct[], today: string): { date: string; remainingMl: number } | undefined {
  const reservable = products.filter((product) => product.reservable);
  const dates = [...new Set(reservable.flatMap((product) => product.dates.filter((day) => hasOffer(product, day)).map((day) => day.date)))].sort();
  const date = suggestedFulfillmentDate(dates, today);
  return date ? { date, remainingMl: litresOn(reservable, date) } : undefined;
}

/** The only size that a customer can take several of. The server has the same rule (`order-intake.ts`). */
const BUCKET_ML = 10_000;
/** The server takes no more in one reservation. */
export const MOST_IN_ONE = 100;
type Package = PublicProduct["packages"][number];

export const canTakeSeveral = (item: Package) => item.volumeMl === BUCKET_ML;

/** The size on the main button: the 10 l bucket, or the largest one. The others are the small links, largest first. */
export function packageSizes(product: PublicProduct): { main?: Package; smaller: Package[] } {
  const sizes = [...product.packages].sort((a, b) => b.volumeMl - a.volumeMl);
  const main = sizes.find(canTakeSeveral) ?? sizes[0];
  return { main, smaller: sizes.filter((item) => item !== main) };
}

/** Whether `item` has the lowest price per litre. Never when there is nothing to compare it with. */
export const isBestPrice = (product: PublicProduct, item: Package) => product.packages.length > 1 && product.packages.every((other) => other === item || other.priceCents / other.volumeMl > item.priceCents / item.volumeMl);

/** How many 10 l buckets the day with the most room can take now. */
export const mostBuckets = (product: PublicProduct) => Math.min(MOST_IN_ONE, Math.max(0, ...product.dates.filter(isOpen).map((day) => Math.floor(day.remainingMl / BUCKET_ML))));

/** The first day that has room for the main size of a berry, and the litres left on it over all berries (rules.md, "Every state"). */
export function nextBucketDay(products: HomeProduct[]): { date: string; remainingMl: number } | undefined {
  const reservable = products.filter((product) => product.reservable);
  const [date] = reservable.flatMap((product) => orderableDays(product, packageSizes(product).main?.volumeMl ?? Infinity).map((day) => day.date)).sort();
  return date ? { date, remainingMl: litresOn(reservable, date) } : undefined;
}

/**
 * `reason` is why a day cannot be chosen: every litre is reserved, too few are left, or the shop takes no orders for it.
 * `canWait`: the day takes orders and has fewer litres than wanted, so a customer can join its waiting list. The server
 * has the same rule (`joinWaitingList`); a day marked sold out by hand never has it (#1196).
 */
export type ShopDay = { date: string; remainingMl: number; reason?: "full" | "few" | "closed"; canWait?: boolean };

/** Every day a berry is on sale, also those without room for `volumeMl`. So their number does not depend on what is ordered. */
export const shopDays = (product: PublicProduct, volumeMl: number): ShopDay[] => product.dates
  .map(({ date, remainingMl, acceptsOrders, soldOut, markedSoldOut }): ShopDay => ({
    date, remainingMl,
    reason: soldOut ? "full" : !acceptsOrders ? "closed" : remainingMl < volumeMl ? "few" : undefined,
    ...acceptsOrders && !markedSoldOut && remainingMl < volumeMl ? { canWait: true } : {},
  }))
  .sort((a, b) => a.date.localeCompare(b.date));

/** Some day of the berry can be waited for with its main size, so a berry whose days are all full can offer the waiting list. */
export const canWaitForBerry = (product: PublicProduct) => {
  const { main } = packageSizes(product);
  return !!main && shopDays(product, main.volumeMl).some((day) => day.canWait);
};
