import type { AuditCategory, AuditDateRange, AuditView } from "@/domain/audit-query";
import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["all", "money", "permissions", "personal"] as const satisfies readonly AuditView[];

/** The last seven days need no parameter, so a plain link opens them. */
export const DEFAULT_RANGE = "7d" satisfies AuditDateRange;
export const RANGES: Array<{ value: AuditDateRange; label: string }> = [{ value: "24h", label: "Last 24 hours" }, { value: "30d", label: "Last 30 days" }, { value: "all", label: "All time" }];
export const AREAS: Array<{ value: AuditCategory; label: string }> = [
  { value: "ORDERS", label: "Orders" },
  { value: "AVAILABILITY", label: "Products, seasons, capacity" },
  { value: "CUSTOMERS", label: "Customers" },
  { value: "PICKERS", label: "Pickers" },
  { value: "USERS", label: "Users" },
  { value: "SYSTEM", label: "Everything else" },
];

/** What the address of the audit log may say. */
export const AUDIT_ADDRESS = { views, filters: { dateRange: RANGES.map(({ value }) => value) as readonly string[], actor: /^.{1,320}$/, category: AREAS.map(({ value }) => value) as readonly string[] } };
export type AuditAddress = AdminListAddress<AuditView, "dateRange" | "actor" | "category">;

const query = ({ view, q, filters }: AuditAddress) => ({ ...(q.trim() && { q: q.trim() }), ...(view !== "all" && { view }), dateRange: filters.dateRange || DEFAULT_RANGE, ...(filters.actor && { actor: filters.actor }), ...(filters.category && { category: filters.category }) });
export const auditRequestPath = (address: AuditAddress) => `/api/admin/audit?${new URLSearchParams({ ...query(address), page: String(address.page), limit: String(address.pageSize) })}`;
export const auditExportPath = (address: AuditAddress) => `/api/admin/audit/export?${new URLSearchParams({ ...query(address), format: "csv" })}`;
/** One entry by its ID, whenever it was written. */
export const auditEntryPath = (id: string) => `/api/admin/audit?${new URLSearchParams({ q: id, dateRange: "all", limit: "1" })}`;
