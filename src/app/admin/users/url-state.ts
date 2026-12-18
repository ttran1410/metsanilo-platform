import type { Role } from "@/lib/permissions";

export type UserRoleFilter = Role | "ALL";

export function parseUsersUrlState(params: URLSearchParams, fallbackSelectedId = "") {
  const role = params.get("role");
  const roleFilter: UserRoleFilter = role === "ADMIN" || role === "MANAGER" || role === "STAFF" || role === "CONTENT_CREATOR" ? role : "ALL";
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("pageSize") ?? params.get("limit") ?? 20);
  return {
    selectedId: params.get("user") ?? fallbackSelectedId, searchQuery: params.get("q") ?? "", roleFilter,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    pageSize: Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100 ? pageSize : 20,
  };
}

export function serializeUsersUrlState(current: URLSearchParams, state: { selectedId: string; searchQuery: string; roleFilter: UserRoleFilter; page: number; pageSize: number }) {
  const next = new URLSearchParams(current.toString());
  next.delete("_rsc");
  next.delete("limit");
  if (state.searchQuery) next.set("q", state.searchQuery); else next.delete("q");
  if (state.roleFilter !== "ALL") next.set("role", state.roleFilter); else next.delete("role");
  if (state.selectedId) next.set("user", state.selectedId); else next.delete("user");
  if (state.page > 1) next.set("page", String(state.page)); else next.delete("page");
  if (state.pageSize !== 20) next.set("pageSize", String(state.pageSize)); else next.delete("pageSize");
  return next;
}
