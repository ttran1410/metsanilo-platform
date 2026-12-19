import type { PublicProduct } from "../order-form";

const canOrderVolume = (product: PublicProduct, volumeMl: number) =>
  product.dates.some((date) => date.acceptsOrders && !date.soldOut && date.remainingMl >= volumeMl);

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
  const productAvailable = requestedProduct?.packages.some((pkg) => canOrderVolume(requestedProduct, pkg.volumeMl)) ?? false;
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
