import { WAITING_LIST_VIEWS, type WaitingListView } from "@/domain/waiting-list-values";
import type { AdminListAddress } from "../shared/use-admin-list";

export type WaitingListAddress = AdminListAddress<WaitingListView, "productId">;

export const WAITING_LIST_ADDRESS = { views: WAITING_LIST_VIEWS, filters: { productId: /^[\w-]{1,80}$/ } };

export function waitingListRequestPath({ view, q, filters, page, pageSize }: WaitingListAddress) {
  const values: Record<string, string> = { q: q.trim(), view, productId: filters.productId, page: page > 1 ? String(page) : "", pageSize: String(pageSize) };
  return `/api/admin/waiting-list?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`;
}
