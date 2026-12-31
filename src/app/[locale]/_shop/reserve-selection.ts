import type { Locale } from "@/lib/format";
import { canOrderProduct, canOrderVolume, newDaysOffer, packageSizes, shopDays, type PublicProduct } from "./catalog";

/** Why the link did not open what it asks for. */
export type ReserveNotice = "sold-out" | "invalid-selection" | "invalid-package";

/**
 * Resolves `?product=&package=` deep links against the reservable catalog.
 * A requested selection that cannot be honoured is never replaced silently:
 * the returned notice tells the customer why the form shows another choice.
 * One in the address counts only when it is known.
 */
export function resolveReserveSelection(
  products: PublicProduct[],
  query: { product?: string; package?: string; notice?: string },
): { initialProductId?: string; initialPackageId?: string; notice?: ReserveNotice } {
  const requestedProduct = query.product ? products.find((item) => item.id === query.product) : undefined;
  const productAvailable = requestedProduct !== undefined && canOrderProduct(requestedProduct);
  const selectedProduct = productAvailable ? requestedProduct : undefined;
  const requestedPackage = selectedProduct && query.package
    ? selectedProduct.packages.find((item) => item.id === query.package)
    : undefined;
  const packageAvailable = requestedPackage !== undefined && canOrderVolume(selectedProduct!, requestedPackage.volumeMl);

  const initialProductId = query.product === undefined ? undefined : (selectedProduct?.id ?? "");
  const initialPackageId = packageAvailable ? requestedPackage.id : undefined;
  const notice: ReserveNotice | undefined =
    requestedProduct && !productAvailable ? "sold-out"
    : query.product && !requestedProduct ? "invalid-selection"
    : query.package && !query.product ? "invalid-selection"
    : selectedProduct && query.package && !requestedPackage ? "invalid-package"
    : requestedPackage && !packageAvailable ? "sold-out"
    : query.notice !== undefined && Object.hasOwn(noticeText, query.notice) ? query.notice as ReserveNotice : undefined;
  return { initialProductId, initialPackageId, notice };
}

/**
 * The berry and size of a link that has no free day, when one of its days can be waited for (#1196). The new looks open
 * its days instead of the notice, so a full day can be pressed; `classic` keeps the notice. `wait=DATE` (the chat, #1200)
 * adds that day while it can still be waited for; a day that is free again, sold out by staff or past adds nothing.
 * `wait=new` opens the form without a day, while no size of the berry fits any day (#1209).
 */
export function waitableSelection(products: PublicProduct[], query: { product?: string; package?: string; wait?: string }): { productId: string; packageId: string; date?: string; newDays?: boolean } | undefined {
  const product = products.find((item) => item.id === query.product);
  const size = product && (query.package ? product.packages.find((item) => item.id === query.package) : packageSizes(product).main);
  if (product && size && query.wait === "new" && newDaysOffer(product)) return { productId: product.id, packageId: size.id, newDays: true };
  const days = product && size ? shopDays(product, size.volumeMl) : [];
  if (!product || !size || !days.some((day) => day.canWait)) return undefined;
  return { productId: product.id, packageId: size.id, ...days.some((day) => day.date === query.wait && day.canWait) ? { date: query.wait } : {} };
}

/** The words of `classic`. The new looks have theirs in `reservation-words.ts`. */
const noticeText: Record<ReserveNotice, Record<Locale, string>> = {
  "sold-out": { fi: "Tämä tuote tai pakkaus on loppuunmyyty. Valitse toinen vaihtoehto.", en: "This product or package is sold out. Please choose another option." },
  "invalid-selection": { fi: "Valintaa ei löytynyt. Valitse tuote alla.", en: "We couldn't find that selection. Please choose a product below." },
  "invalid-package": { fi: "Pyydettyä pakkausta ei löytynyt tälle tuotteelle. Tarkista alla valittu pakkaus ennen varaamista.", en: "We couldn't find the requested package for this product. Please check the package selected below before reserving." },
};

export const reserveNoticeText = (notice: ReserveNotice | undefined, locale: Locale) => notice ? noticeText[notice][locale] : "";
