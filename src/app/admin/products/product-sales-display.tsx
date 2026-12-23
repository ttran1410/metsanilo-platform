import type { ProductSales, ProductSaleState } from "@/domain/product-sales";
import { formatRange } from "../seasons/season-model";

export const SALE_STATE_LABELS: Record<ProductSaleState, string> = {
  IN_SEASON: "In season", PAUSED: "Paused", UPCOMING: "Upcoming", NO_HARVEST: "No harvest planned", ARCHIVED: "Archived",
};

const TONES: Record<ProductSaleState, { dot: string; badge: string }> = {
  IN_SEASON: { dot: "is-success", badge: "bg-emerald-50 text-emerald-900 border-emerald-300" },
  PAUSED: { dot: "is-warning", badge: "bg-amber-50 text-amber-900 border-amber-300" },
  UPCOMING: { dot: "is-warning", badge: "bg-amber-50 text-amber-900 border-amber-300" },
  NO_HARVEST: { dot: "is-neutral", badge: "bg-surface-muted text-ink border-line" },
  ARCHIVED: { dot: "is-neutral", badge: "bg-surface-muted text-ink border-line" },
};

export function SaleStateBadge({ state }: { state: ProductSaleState }) {
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${TONES[state].badge}`}>
    <span className={`admin-status-dot mr-1 ${TONES[state].dot}`} aria-hidden="true" />
    {SALE_STATE_LABELS[state]}
  </span>;
}

/** Every date range the product still sells on or is planned for; a gap between two harvests stays visible. */
export function saleDatesText(sales: ProductSales) {
  return sales.windows.length ? sales.windows.map(formatRange).join(", ") : "No harvest planned";
}
