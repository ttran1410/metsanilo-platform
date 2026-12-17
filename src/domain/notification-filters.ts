import { z } from "zod";
import { fromZodError } from "./errors";
import { NOTIFICATION_FILTER_LIMITS } from "./notification-filter-limits";

export const notificationStateValues = ["ALL", "UNREAD", "READ"] as const;
export const notificationSeverityValues = ["HIGH", "STANDARD", "INFO"] as const;

export type NotificationStateFilter = (typeof notificationStateValues)[number];
export type NotificationSeverity = (typeof notificationSeverityValues)[number];

export type NotificationFilters = {
  state?: NotificationStateFilter;
  category?: string;
  severity?: NotificationSeverity;
  query?: string;
};

export function normalizeNotificationFilterText(value: string | undefined) {
  return value?.trim() || undefined;
}

export function normalizeNotificationEnumText(value: unknown) {
  return typeof value === "string" ? value.trim().toUpperCase() : value;
}

const notificationFilterTextSchema = (maxLength: number) => z.preprocess(
  (value) => typeof value === "string" ? normalizeNotificationFilterText(value) : value,
  z.string().max(maxLength).optional(),
);

export const notificationFiltersSchema = z.object({
  state: z.preprocess(normalizeNotificationEnumText, z.enum(notificationStateValues).optional()),
  category: notificationFilterTextSchema(NOTIFICATION_FILTER_LIMITS.maxCategoryLength),
  severity: z.preprocess(normalizeNotificationEnumText, z.enum(notificationSeverityValues).optional()),
  query: notificationFilterTextSchema(NOTIFICATION_FILTER_LIMITS.maxQueryLength),
}).transform((filters) => ({
  ...filters,
  category: filters.category === "ALL" ? undefined : filters.category,
}));

export function parseNotificationFilters(input: unknown): NotificationFilters {
  const parsed = notificationFiltersSchema.safeParse(input);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid notification filters");
  return parsed.data;
}
