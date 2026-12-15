import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { hasListQuery } from "./admin-list-query";

const adminOrdersSortSchema = z.object({
  sort: z.enum(["fulfillment", "ref", "customer", "source", "payment", "status"]).default("fulfillment"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});

export type AdminOrdersSort = {
  field: z.infer<typeof adminOrdersSortSchema>["sort"];
  direction: z.infer<typeof adminOrdersSortSchema>["direction"];
};

export const DEFAULT_ADMIN_ORDERS_SORT: AdminOrdersSort = { field: "fulfillment", direction: "desc" };

export function parseAdminOrdersSort(request: Request): AdminOrdersSort {
  const params = new URL(request.url).searchParams;
  const parsed = adminOrdersSortSchema.safeParse({
    sort: params.get("sort") ?? undefined,
    direction: params.get("direction") ?? undefined,
  });
  if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid order sort", 422);
  return { field: parsed.data.sort, direction: parsed.data.direction };
}

export function hasAdminOrdersListQuery(request: Request) {
  const params = new URL(request.url).searchParams;
  return hasListQuery(request) || params.has("sort") || params.has("direction");
}