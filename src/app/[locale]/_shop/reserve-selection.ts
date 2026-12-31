import type { Locale } from "@/lib/format";
import { canOrderProduct, canOrderVolume, type PublicProduct } from "./catalog";

/**
 * Resolves `?product=&package=` deep links against the reservable catalog.
 * A requested selection that cannot be honoured is never replaced silently:
 * the returned notice tells the customer why the form shows another choice.
 */
export function resolveReserveSelection(
  products: PublicProduct[],
  query: { product?: string; package?: string; notice?: string },
): { initialProductId?: string; initialPackageId?: string; notice?: string } {
  const requestedProduct = query.product ? products.find((item) => item.id === query.product) : undefined;
  const productAvailable = requestedProduct !== undefined && canOrderProduct(requestedProduct);
  const selectedProduct = productAvailable ? requestedProduct : undefined;
  const requestedPackage = selectedProduct && query.package
    ? selectedProduct.packages.find((item) => item.id === query.package)
    : undefined;
  const packageAvailable = requestedPackage !== undefined && canOrderVolume(selectedProduct!, requestedPackage.volumeMl);

  const initialProductId = query.product === undefined ? undefined : (selectedProduct?.id ?? "");
  const initialPackageId = packageAvailable ? requestedPackage.id : undefined;
  const notice: string | undefined =
    requestedProduct && !productAvailable ? "sold-out"
    : query.product && !requestedProduct ? "invalid-selection"
    : query.package && !query.product ? "invalid-selection"
    : selectedProduct && query.package && !requestedPackage ? "invalid-package"
    : requestedPackage && !packageAvailable ? "sold-out"
    : query.notice;
  return { initialProductId, initialPackageId, notice };
}

const noticeText: Record<string, Record<Locale, string>> = {
  "sold-out": { fi: "Tämä tuote tai pakkaus on loppuunmyyty. Valitse toinen vaihtoehto.", en: "This product or package is sold out. Please choose another option." },
  "invalid-selection": { fi: "Valintaa ei löytynyt. Valitse tuote alla.", en: "We couldn't find that selection. Please choose a product below." },
  "invalid-package": { fi: "Pyydettyä pakkausta ei löytynyt tälle tuotteelle. Tarkista alla valittu pakkaus ennen varaamista.", en: "We couldn't find the requested package for this product. Please check the package selected below before reserving." },
};

/** `notice` can come from the address, so an unknown one says nothing. */
export const reserveNoticeText = (notice: string | undefined, locale: Locale) => notice && Object.hasOwn(noticeText, notice) ? noticeText[notice][locale] : "";
