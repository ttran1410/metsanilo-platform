import type { CSSProperties } from "react";
import { Archive, CalendarClock, CircleCheck, CirclePause, EyeOff, TriangleAlert, type LucideIcon } from "lucide-react";
import type { getAdminProductDetailWithAvailability } from "@/domain/admin-products-actions";
import type { ProductGap } from "@/domain/product-sales";
import type { listManagerProducts } from "@/domain/products";
import { orderDay, orderLitres, orderMoney } from "../orders/list/order-presentation";
import { AdminBadge } from "../ui/admin-controls";
import type { ProductSection } from "./url-state";

/** How the product list and the editor say what a product is and what it lacks. */

export type ProductItem = Awaited<ReturnType<typeof listManagerProducts>>[number];
export type ProductDetail = NonNullable<Awaited<ReturnType<typeof getAdminProductDetailWithAvailability>>>;
export type ProductRecord = ProductItem["product"];
export type ProductPackage = ProductItem["packages"][number];
export type ProductColor = NonNullable<ProductRecord["color"]>;

/** What stops the sale first, then what is only advice. */
const GAPS: Array<{ gap: ProductGap; label: string; short: string; text: string }> = [
  { gap: "PACKAGE", label: "Package missing", short: "No package", text: "Customers cannot order it without a package." },
  { gap: "HARVEST", label: "Harvest missing", short: "No harvest", text: "Customers cannot order it before it has a harvest that has started." },
  { gap: "CAPACITY", label: "Litres missing", short: "No litres", text: "Customers cannot order it before litres are planned." },
  { gap: "NAME_EN", label: "Name in English missing", short: "No English", text: "English visitors see no name." },
  { gap: "DESCRIPTION_EN", label: "English text missing", short: "No English", text: "English visitors see no description." },
  { gap: "DESCRIPTION_FI", label: "Finnish text missing", short: "No Finnish", text: "Finnish visitors see no description." },
  { gap: "PHOTO", label: "Photo missing", short: "No photo", text: "Customers see no photo." },
];
export const gapsOf = ({ gaps }: Pick<ProductItem, "gaps">) => GAPS.filter(({ gap }) => gaps.includes(gap));

type State = { tone: "good" | "needs" | "neutral"; label: string; short: string; Icon: LucideIcon; more: string[] };
export function productState(item: ProductItem): State {
  const { product, sales, selling } = item;
  const plain = (label: string, Icon: LucideIcon): State => ({ tone: "neutral", label, short: label, Icon, more: [] });
  if (!product.active) return plain("Archived", Archive);
  const gaps = gapsOf(item);
  // Hiding is a choice, so it comes before what is missing; that stays listed under it.
  if (sales.hiddenOffSeason && (product.showOnReserve || product.showOnHomepage)) return { ...plain("Hidden, out of season", EyeOff), short: "Hidden", more: gaps.map(({ label }) => label) };
  const [first, ...rest] = gaps;
  if (first) return { tone: "needs", label: first.label, short: first.short, Icon: TriangleAlert, more: rest.map(({ label }) => label) };
  if (selling) return { ...plain("Selling", CircleCheck), tone: "good" };
  if (sales.state === "PAUSED") return plain("Paused", CirclePause);
  if (sales.state === "UPCOMING") return plain(`Starts ${orderDay(sales.windows[0].startDate)}`, CalendarClock);
  if (!product.showOnReserve) return product.showOnHomepage ? { ...plain("Staff orders only", EyeOff), short: "Staff only" } : plain("Hidden", EyeOff);
  return plain("No litres now", CalendarClock);
}

export function ProductStateBadge({ item, short = false }: { item: ProductItem; short?: boolean }) {
  const { tone, label, short: few, Icon } = productState(item);
  return <AdminBadge tone={tone} icon={<Icon aria-hidden="true" />}>{short ? few : label}</AdminBadge>;
}

export const colorStyle = (color: ProductColor | null) => (color ? { "--ui-product-color": `var(--ui-product-${color})` } : undefined) as CSSProperties | undefined;
/** The product's colour on a tinted square. */
export function ProductMark({ color }: { color: ProductColor | null }) {
  return <span className="ui-product-mark" style={colorStyle(color)} aria-hidden="true" />;
}

export const packagePrices = ({ packages }: Pick<ProductItem, "packages">) => packages.filter(({ active }) => active).sort((a, b) => a.volumeMl - b.volumeMl).map(({ volumeMl, priceCents }) => `${orderLitres(volumeMl)} ${orderMoney(priceCents)}`).join(", ");
/** The harvest that sells now or next. */
export function harvestDates({ sales: { windows } }: Pick<ProductItem, "sales">) {
  return windows.length > 0 ? `${orderDay(windows[0].startDate, { names: false })} – ${orderDay(windows[0].endDate, { names: false })}` : null;
}

/** The page where customers find the product, or null when they do not. There is no page for one product (#801). */
export function shopPageOf({ product, packages, sales }: Pick<ProductItem, "product" | "packages" | "sales">) {
  if (!product.active || sales.hiddenOffSeason || !packages.some(({ active }) => active)) return null;
  return product.showOnReserve ? `/fi/reserve?product=${encodeURIComponent(product.id)}` : product.showOnHomepage ? "/fi" : null;
}

/** Why `shopPageOf` has no page, for the place where its link would be. */
export function notInShop(item: Pick<ProductItem, "product" | "packages" | "sales">) {
  if (shopPageOf(item)) return null;
  const { product, packages } = item;
  return !product.active ? "This product is archived." : !packages.some(({ active }) => active) ? "Customers can choose no package."
    : !product.showOnReserve && !product.showOnHomepage ? "This product is hidden from customers." : "It is out of season and hidden until its next harvest.";
}

/** Why only staff can take orders for a product with nothing else to stop them, or null. A pause and a missing step stop staff too. */
export function staffOnlyReason(item: ProductItem) {
  const { product, sales } = item;
  if (!product.active || product.showOnReserve || sales.state === "PAUSED" || sellChecks(item).some(({ done, advice }) => !done && !advice)) return null;
  return product.showOnHomepage && !sales.hiddenOffSeason ? "Customers see it on the front page, but only staff can take orders for it." : "Customers do not see it. Staff can still take orders for it.";
}

export type SellCheck = { id: string; label: string; done: boolean; /** The product sells without it. */ advice?: boolean; section: ProductSection; /** The field to write in. */ field?: string };
export function sellChecks(item: ProductItem): SellCheck[] {
  const { gaps, packages, sales } = item;
  const lacks = (gap: ProductGap) => gaps.includes(gap);
  const sold = packages.filter(({ active }) => active).length;
  return [
    { id: "package", label: sold > 1 ? `${sold} packages with a price` : "Package with a price", done: !lacks("PACKAGE"), section: "packages" },
    { id: "harvest", label: lacks("HARVEST") || !sales.windows.length ? "Harvest" : `Harvest until ${orderDay(sales.windows[0].endDate, { names: false })}`, done: !lacks("HARVEST"), section: "harvest" },
    { id: "litres", label: "Litres to sell", done: !lacks("CAPACITY"), section: "harvest" },
    { id: "finnish", label: "Finnish text", done: !lacks("DESCRIPTION_FI"), advice: true, section: "text", field: "descriptionFi" },
    { id: "english", label: "English text", done: !lacks("NAME_EN") && !lacks("DESCRIPTION_EN"), advice: true, section: "text", field: lacks("NAME_EN") ? "nameEn" : "descriptionEn" },
    { id: "photo", label: "Photo", done: !lacks("PHOTO"), advice: true, section: "photos" },
  ];
}
