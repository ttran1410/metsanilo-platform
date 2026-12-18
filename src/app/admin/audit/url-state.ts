import {
  AUDIT_CATEGORIES,
  AUDIT_DATE_RANGES,
  AUDIT_MAX_PAGE,
  AUDIT_SEVERITIES,
  type AuditCategory,
  type AuditDateRange,
  type AuditSeverity,
} from "@/domain/audit-query";

function oneOf<T extends string>(allowed: readonly T[], value: string | null): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

export function parseAuditUrlState(params: URLSearchParams) {
  const page = Number(params.get("page") ?? "1");
  return {
    selectedAuditId: params.get("audit"),
    searchQuery: params.get("q") ?? params.get("search") ?? "",
    severityFilter: oneOf<AuditSeverity | "ALL">(AUDIT_SEVERITIES, params.get("severity")) ?? "ALL",
    categoryFilter: oneOf<AuditCategory | "ALL">(AUDIT_CATEGORIES, params.get("category")) ?? "ALL",
    actorFilter: params.get("actor")?.trim() || "ALL",
    dateRange: oneOf(AUDIT_DATE_RANGES, params.get("dateRange")) ?? "7d",
    currentPage: Number.isInteger(page) && page >= 1 && page <= AUDIT_MAX_PAGE ? page : 1,
  };
}

export function serializeAuditUrlState(current: URLSearchParams, state: { selectedAuditId: string | null; searchQuery: string; severityFilter: AuditSeverity | "ALL"; categoryFilter: AuditCategory | "ALL"; actorFilter: string; dateRange: AuditDateRange; currentPage: number }) {
  const next = new URLSearchParams(current.toString());
  next.delete("_rsc");
  if (state.searchQuery) next.set("q", state.searchQuery); else next.delete("q");
  next.delete("search");
  if (state.severityFilter !== "ALL") next.set("severity", state.severityFilter); else next.delete("severity");
  if (state.categoryFilter !== "ALL") next.set("category", state.categoryFilter); else next.delete("category");
  if (state.actorFilter !== "ALL") next.set("actor", state.actorFilter); else next.delete("actor");
  if (state.dateRange !== "7d") next.set("dateRange", state.dateRange); else next.delete("dateRange");
  if (state.currentPage > 1) next.set("page", String(state.currentPage)); else next.delete("page");
  if (state.selectedAuditId) next.set("audit", state.selectedAuditId); else next.delete("audit");
  return next;
}
