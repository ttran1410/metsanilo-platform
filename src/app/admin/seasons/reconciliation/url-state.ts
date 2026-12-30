import type { ReconciliationGroup } from "@/domain/season-reconciliation";
import { isCompleteDay } from "../../shared/day-input";
import type { AdminListAddress } from "../../shared/use-admin-list";

const views = ["SUGGESTED", "AMBIGUOUS", "CONFLICT", "MISSING", "LINKED"] as const satisfies readonly ReconciliationGroup[];
export type ReviewFilter = "productId" | "from" | "to";
export type ReviewAddress = AdminListAddress<ReconciliationGroup, ReviewFilter>;

const day = /^\d{4}-\d{2}-\d{2}$/;
/** What the address of Review orders may say. The view keeps its old name, `group`, so saved links still work. */
export const REVIEW_ADDRESS = { views, viewKey: "group", filters: { productId: /^.{1,100}$/, from: day, to: day } };

/** A day that does not exist, such as 31 February, filters nothing. */
export function existingDays({ from, to }: ReviewAddress["filters"]) {
  return { from: isCompleteDay(from) ? from : "", to: isCompleteDay(to) ? to : "" };
}

export function reviewRequestPath({ view, page, filters }: Pick<ReviewAddress, "view" | "page" | "filters">) {
  const used = Object.entries({ productId: filters.productId, ...existingDays(filters) }).filter(([, value]) => value);
  return `/api/admin/seasons/reconciliation/preview?${new URLSearchParams([["group", view], ["page", String(page)], ...used])}`;
}
