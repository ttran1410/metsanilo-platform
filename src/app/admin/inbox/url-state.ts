import { INBOX_VIEWS, type InboxView } from "@/domain/inbox/inbox-values";
import type { AdminListAddress } from "../shared/use-admin-list";

/** `customer` is 1 while the customer covers a phone, or lies beside the conversation on a tablet. */
export type InboxAddress = AdminListAddress<InboxView, "customer">;
export const INBOX_ADDRESS = { views: INBOX_VIEWS, filters: { customer: ["1"] } as const };

export const conversationHref = (id: string) => `/admin/inbox?open=${encodeURIComponent(id)}`;

/** What the list shows, without the open conversation. */
export function inboxListQuery({ view, q, page, pageSize }: Pick<InboxAddress, "view" | "q" | "page" | "pageSize">) {
  const values: Record<string, string> = { view, q: q.trim(), page: page > 1 ? String(page) : "", pageSize: String(pageSize) };
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();
}
