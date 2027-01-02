import { randomUUID } from "node:crypto";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { visitorAddress } from "@/app/api/request";
import { db } from "@/db/client";
import { getPublicCatalog, getStorefrontShop } from "@/domain/availability";
import { DomainError } from "@/domain/errors";
import { listPaymentMethods } from "@/domain/payment-methods";
import { PICKER_PAGE_LIMIT, readPickerPage } from "@/domain/picker-links";
import { findDefaultLocation, pickupDetails } from "@/domain/pickup-details";
import { readOrderLink } from "@/domain/order-links";
import { limitRequests } from "@/domain/request-limits";
import { getReviewRollup, listFeaturedReviews, listPublishedReviews } from "@/domain/reviews";
import { countryOf } from "@/domain/shop-location";
import { isLocale, todayInTimezone, type Locale } from "@/lib/format";
import { PrivateLinkToken } from "@/lib/private-link";
import { homeProducts, nextBucketDay, nextPickup, reserveProducts } from "./catalog";
import { reserveNoticeText, resolveReserveSelection, waitableSelection } from "./reserve-selection";
import type { ReservationSetup } from "./use-reservation";

/** The shop as every page shows it, read once for each request. */
export const storefrontShop = cache(async () => getStorefrontShop(db()));

type StorefrontShop = NonNullable<Awaited<ReturnType<typeof storefrontShop>>>;
export type ShopInfo = Pick<StorefrontShop, "contactPhone" | "contactEmail" | "logoUrl" | "storefrontLook" | "storefrontTheme" | "reviewsVisible" | "howItWorksVisible" | "aboutUsVisible" | "pickersVisible" | "chatEnabled">;

/** Only what a look may show, so the rest of the shop's settings cannot reach a browser. */
const shopInfo = ({ contactPhone, contactEmail, logoUrl, storefrontLook, storefrontTheme, reviewsVisible, howItWorksVisible, aboutUsVisible, pickersVisible, chatEnabled }: ShopInfo): ShopInfo => ({
  contactPhone, contactEmail, logoUrl, storefrontLook, storefrontTheme, reviewsVisible, howItWorksVisible, aboutUsVisible,
  // Only `true` shows the page and its links: a value that cannot be read counts as off (#1186).
  pickersVisible: pickersVisible === true,
  // The website chat (#1200): only `true` shows its button.
  chatEnabled: chatEnabled === true,
});

/** The payment methods that are on in Settings. */
const paymentMethodsOn = async () => (await listPaymentMethods(db())).filter(({ enabled }) => enabled).map(({ method }) => method);

/** How to reserve and About us. Without a `shop` when it is not configured. */
export async function loadInfo(locale: Locale) {
  const shop = await storefrontShop();
  return shop ? { locale, shop: shopInfo(shop), today: todayInTimezone(shop.timezone), paymentMethods: await paymentMethodsOn(), /** Customers can ask to cancel on their order's page (#1221). */ orderPages: shop.orderPageVisible } : { locale, paymentMethods: [] };
}

/** Become a picker (#1186). Nothing while the page is off. Read also while the web shop is paused, like About us. */
export async function loadPickerPage(locale: Locale) {
  const shop = await storefrontShop();
  if (shop?.pickersVisible !== true) return undefined;
  const fi = locale === "fi";
  return {
    locale,
    shop: shopInfo(shop),
    today: todayInTimezone(shop.timezone),
    country: countryOf(shop),
    /** What the two quality levels mean, from Settings (#1188). */
    levels: { clean: fi ? shop.pickerCleanFi : shop.pickerCleanEn, needsCleaning: fi ? shop.pickerNeedsCleaningFi : shop.pickerNeedsCleaningEn },
  };
}

/** The page behind the private link of an order (#1218). Read also while the web shop is paused. `secret` is the last part of the address: never log it, or an error that holds it. */
export async function loadOrderPage(locale: Locale, secret: string) {
  const shop = await storefrontShop();
  if (!shop) return undefined;
  const order = await readOrderLink(db(), PrivateLinkToken.read(secret));
  // Only these two lead to reserving again.
  const over = order.state === "OPEN" && (order.stage === "CANCELLED" || order.stage === "NOT_PICKED_UP");
  const seasonOver = over && (await getPublicCatalog(db()))?.seasonOver === true;
  return {
    locale,
    shop: shopInfo(shop),
    today: todayInTimezone(shop.timezone),
    country: countryOf(shop),
    order,
    /** For an order that has not been handed over. */
    paymentMethods: order.state === "OPEN" && order.coming ? await paymentMethodsOn() : [],
    /** False while the web shop is paused or the season is over: then the page does not lead to reserving again. */
    canReserve: shop.active && !seasonOver,
    /** By the rule of the reservation page (#1402). Read only for an order that was cancelled or not collected. */
    seasonOver,
    /** For sending the review or asking to cancel, and only while the page offers one of them. A `PrivateLinkToken` cannot go to the browser: it hides itself. */
    linkToken: order.state === "OPEN" && (order.review === "FORM" || order.coming?.cancel === "CAN_ASK") ? secret : undefined,
  };
}

/**
 * The picker's own page (#1190). It never depends on the page "Become a picker" or on the paused web shop. `page` is null
 * for every link that does not work. Opening it counts towards the same limit as `GET /api/public/picker/[token]`.
 */
export async function loadPickerOwnPage(locale: Locale, link: string) {
  const shop = await storefrontShop();
  if (!shop) return undefined;
  const base = { locale, link, shop: shopInfo(shop), today: todayInTimezone(shop.timezone) };
  try {
    await limitRequests(db(), PICKER_PAGE_LIMIT, visitorAddress({ headers: await headers() }));
  } catch (error) {
    if (error instanceof DomainError && error.status === 429) return { ...base, page: null, tooMany: true };
    throw error;
  }
  return { ...base, page: await readPickerPage(db(), link), tooMany: false };
}

/** The privacy notice and the Cookies page. Nothing when the shop is not configured. */
export async function loadLegal() {
  const shop = await storefrontShop();
  return shop && { shop: shopInfo(shop), today: todayInTimezone(shop.timezone), businessName: shop.businessName, businessId: shop.businessId, /** So the two texts say so only while it is true. */ countsVisits: shop.visitCountingEnabled, orderPages: shop.orderPageVisible };
}

/** Next.js draws the not-found pages with every page, so a failed read must not break the page itself: they show the first colours then. */
export const shopForNotFound = async () => {
  const shop = await storefrontShop().catch(() => undefined);
  return shop && { shop: shopInfo(shop), today: todayInTimezone(shop.timezone) };
};

export function pageLocale(value: string): Locale {
  if (!isLocale(value)) notFound();
  return value;
}

/** The average of every published review. Nothing while the shop hides its reviews or has none. */
async function loadReviewScore(shop: ShopInfo) {
  if (!shop.reviewsVisible) return undefined;
  const { ratingAvg, reviewCount } = await getReviewRollup(db());
  return reviewCount > 0 ? { ratingAvg, reviewCount } : undefined;
}

/** The chosen reviews for the home and reservation pages. Nothing while the shop hides its reviews or has chosen none. */
async function loadHighlights(shop: ShopInfo, locale: Locale) {
  const reviews = shop.reviewsVisible ? await listFeaturedReviews(db(), 3, locale) : [];
  if (reviews.length === 0) return undefined;
  const { ratingAvg, reviewCount } = await getReviewRollup(db());
  return { reviews, ratingAvg, reviewCount };
}

/** Nothing when the shop is not configured. */
export async function loadHome(locale: Locale) {
  const catalog = await getPublicCatalog(db());
  if (!catalog) return undefined;
  const { shop, today } = catalog;
  const paused = !shop.active;
  const products = homeProducts(catalog, locale);
  return {
    locale,
    shop: shopInfo(shop),
    shopName: locale === "fi" ? shop.nameFi : shop.nameEn,
    today,
    paused,
    /** The last season has ended, and none is active or upcoming. */
    seasonOver: catalog.seasonOver,
    products,
    nextPickup: paused ? undefined : nextPickup(products, today),
    /** As the new looks count it: the first day with room for a bucket. */
    nextBucketDay: paused ? undefined : nextBucketDay(products),
    pickupName: pickupDetails(shop, await findDefaultLocation(db(), shop.id, "PICKUP"), locale).name,
    /** A berry whose days are all full offers the waiting list (#1196). Never while paused. */
    waitingList: !paused && shop.waitingListVisible === true,
    highlights: await loadHighlights(shop, locale),
  };
}

/** Nothing when the shop is not configured. */
export async function loadReserve(locale: Locale, query: { product?: string; package?: string; notice?: string; wait?: string }) {
  const catalog = await getPublicCatalog(db());
  if (!catalog) return undefined;
  const { shop, today } = catalog;
  const products = reserveProducts(catalog, locale);
  const { initialProductId, initialPackageId, notice } = resolveReserveSelection(products, query);
  const waitable = shop.waitingListVisible === true ? waitableSelection(products, query) : undefined;
  const reservation: ReservationSetup | undefined = shop.active
    ? {
        locale,
        products,
        initialProductId,
        initialPackageId,
        today,
        idempotencyKey: randomUUID(),
        privacyNoticeUrl: locale === "fi" ? "/fi/tietosuoja" : "/en/privacy",
        pickup: pickupDetails(shop, await findDefaultLocation(db(), shop.id, "PICKUP"), locale),
        country: countryOf(shop),
        usualCity: shop.usualCity,
        contact: { phone: shop.contactPhone, email: shop.contactEmail, hours: shop.contactHours },
        paymentMethods: await paymentMethodsOn(),
        waitingList: shop.waitingListVisible === true,
        waitFor: waitable && (notice === "sold-out" || waitable.date || waitable.newDays) ? waitable : undefined,
      }
    : undefined;
  return {
    locale,
    shop: shopInfo(shop),
    today,
    /** Missing while the shop has paused its web reservations. */
    reservation,
    seasonOver: catalog.seasonOver,
    notice,
    noticeText: reserveNoticeText(notice, locale),
    /** Of all the reviews, so it shows also when none is chosen. */
    reviewScore: await loadReviewScore(shop),
    highlights: await loadHighlights(shop, locale),
  };
}

/** The berries of the reservation page as they are now. Refused when that page shows none: no shop, or a pause. */
export async function loadReservableProducts(locale: Locale) {
  const catalog = await getPublicCatalog(db());
  if (!catalog) throw new DomainError("NOT_FOUND", "Shop is not configured", 404);
  if (!catalog.shop.active) throw new DomainError("SHOP_PAUSED", "The web shop is paused", 409);
  return reserveProducts(catalog, locale);
}

/** Nothing when the shop hides its reviews. */
export async function loadReviews(locale: Locale) {
  const shop = await storefrontShop();
  if (!shop?.reviewsVisible) return undefined;
  const published = await listPublishedReviews(db(), { locale });
  return {
    locale,
    shop: shopInfo(shop),
    timezone: shop.timezone,
    today: todayInTimezone(shop.timezone),
    reviews: Array.isArray(published) ? published : published.items,
    rollup: await getReviewRollup(db()),
  };
}

/** Nothing when the shop hides its reviews. */
export async function loadWriteReview(locale: Locale) {
  const shop = await storefrontShop();
  return shop?.reviewsVisible ? { locale, shop: shopInfo(shop), today: todayInTimezone(shop.timezone), country: countryOf(shop) } : undefined;
}

export type HomeData = NonNullable<Awaited<ReturnType<typeof loadHome>>>;
export type ReserveData = NonNullable<Awaited<ReturnType<typeof loadReserve>>>;
export type InfoData = Awaited<ReturnType<typeof loadInfo>>;
export type PickerData = NonNullable<Awaited<ReturnType<typeof loadPickerPage>>>;
export type OrderPageData = NonNullable<Awaited<ReturnType<typeof loadOrderPage>>>;
export type WriteReviewData = NonNullable<Awaited<ReturnType<typeof loadWriteReview>>>;
export type ReviewsData = NonNullable<Awaited<ReturnType<typeof loadReviews>>>;
