import type { ReconciliationGroup } from "@/domain/season-reconciliation";
import { isCompleteDay } from "../../shared/day-input";

const GROUPS: readonly ReconciliationGroup[] = ["SUGGESTED", "AMBIGUOUS", "CONFLICT", "MISSING", "LINKED"];

/** The URL owns the group, page and filters, so a reload or Back shows the same orders. Empty text means no filter. */
export type ReviewUrlState = { group: ReconciliationGroup; page: number; productId: string; from: string; to: string };

export function parseReviewUrlState(params: URLSearchParams): ReviewUrlState {
  const page = Number(params.get("page"));
  const day = (key: string) => { const value = params.get(key) ?? ""; return isCompleteDay(value) ? value : ""; };
  return {
    group: GROUPS.find((group) => group === params.get("group")) ?? "SUGGESTED",
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    productId: params.get("productId") ?? "",
    from: day("from"),
    to: day("to"),
  };
}

/** Also the query of the preview request. */
export function serializeReviewUrlState(state: ReviewUrlState) {
  const params = new URLSearchParams({ group: state.group, page: String(state.page) });
  for (const key of ["productId", "from", "to"] as const) if (state[key]) params.set(key, state[key]);
  return params.toString();
}
