import type { listManagerProducts } from "@/domain/products";
import type { FormProduct } from "../orders/form/order-form-model";

/** Only what the form shows. A past order can hold berries that are not sold any more. */
export function formProducts(products: Awaited<ReturnType<typeof listManagerProducts>>, { onSaleOnly }: { onSaleOnly: boolean }): FormProduct[] {
  return products.filter(({ product }) => product.active || !onSaleOnly).map(({ product: { id, nameEn, color, active }, packages }) => ({
    product: { id, nameEn, color, active },
    packages: packages.filter((item) => item.active || !onSaleOnly).map((item) => ({ id: item.id, labelEn: item.labelEn, volumeMl: item.volumeMl, priceCents: item.priceCents, active: item.active })),
  })).filter(({ packages }) => packages.length > 0);
}
