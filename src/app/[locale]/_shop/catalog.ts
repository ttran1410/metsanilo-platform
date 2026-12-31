import type { PublicProduct } from "@/domain/storefront-offer";

/** The rules of what can be ordered are in the domain, so the chat answers from the same ones (#1198). */
export * from "@/domain/storefront-offer";

/** The large photo of a berry, and the others. */
export function photosOf(product: PublicProduct) {
  const large = product.media.find((image) => image.isPrimary) ?? product.media[0];
  return { large, more: product.media.filter((image) => image !== large) };
}
