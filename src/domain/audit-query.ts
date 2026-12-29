import { z } from "zod";
import { fromZodError } from "./errors";

export const AUDIT_SEVERITIES = ["HIGH", "MEDIUM", "STANDARD"] as const;
export const AUDIT_CATEGORIES = ["ORDERS", "USERS", "CUSTOMERS", "AVAILABILITY", "SYSTEM"] as const;
export const AUDIT_VIEWS = ["all", "money", "permissions", "personal"] as const;
export const AUDIT_DATE_RANGES = ["24h", "7d", "30d", "all"] as const;
export const AUDIT_EXPORT_FORMATS = ["csv", "json"] as const;
export const AUDIT_MAX_PAGE = 10_000;

export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
export type AuditView = (typeof AUDIT_VIEWS)[number];
export type AuditDateRange = (typeof AUDIT_DATE_RANGES)[number];

const filterSchema = z.object({
  search: z.string().trim().max(160).default(""),
  view: z.enum(AUDIT_VIEWS).default("all"),
  severity: z.enum(["ALL", ...AUDIT_SEVERITIES]).default("ALL"),
  category: z.enum(["ALL", ...AUDIT_CATEGORIES]).default("ALL"),
  actor: z.string().trim().min(1).max(320).default("ALL"),
  dateRange: z.enum(AUDIT_DATE_RANGES).default("all"),
});

const listSchema = filterSchema.extend({
  page: z.coerce.number().int().min(1).max(AUDIT_MAX_PAGE).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(15),
});

const exportSchema = filterSchema.extend({
  format: z.enum(AUDIT_EXPORT_FORMATS).default("csv"),
});

export type AuditListQuery = z.infer<typeof listSchema>;
export type AuditExportQuery = z.infer<typeof exportSchema>;

function parseWith<T extends z.ZodType>(schema: T, params: URLSearchParams): z.infer<T> {
  const input: Record<string, string> = Object.fromEntries(params.entries());
  // `q` is canonical; `search` is the legacy alias.
  const search = params.get("q") ?? params.get("search");
  delete input.q;
  if (search !== null) input.search = search;
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid audit query");
  return parsed.data;
}

export function parseAuditListQuery(params: URLSearchParams): AuditListQuery {
  return parseWith(listSchema, params);
}

export function parseAuditExportQuery(params: URLSearchParams): AuditExportQuery {
  return parseWith(exportSchema, params);
}
