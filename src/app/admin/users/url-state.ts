import type { AdminListAddress } from "../shared/use-admin-list";
import { ROLES } from "./user-access";

const views = ["all", "active", "suspended"] as const;
export type UserView = (typeof views)[number];

/** What the address of the Users list may say. */
export const USERS_ADDRESS = { views, filters: { role: ROLES.map(({ value }) => value) as readonly string[] } };

export function usersRequestPath({ view, q, filters, page, pageSize }: AdminListAddress<UserView, "role">) {
  const params = new URLSearchParams({ q: q.trim(), page: String(page), pageSize: String(pageSize), ...(view !== "all" && { status: view }), ...(filters.role && { role: filters.role }) });
  return `/api/admin/users?${params}`;
}
