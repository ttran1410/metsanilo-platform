"use client";

import { DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";

/** What order screens show until, or unless, the shop's own source list loads. */
export const FALLBACK_ORDER_SOURCES: Array<{ key: string; labelEn: string }> = DEFAULT_ORDER_SOURCES.map(({ key, labelEn }) => ({ key, labelEn }));

export type AdminOrderSourceOption = {
  id: string;
  key: string;
  labelFi: string;
  labelEn: string;
  active: boolean;
  sortOrder: number;
};

let orderSourcesPromise: Promise<AdminOrderSourceOption[] | null> | null = null;
let orderSourcesFetchedAt = 0;

export function getAdminOrderSources() {
  const now = Date.now();
  if (orderSourcesPromise && now - orderSourcesFetchedAt < 15_000) return orderSourcesPromise;
  orderSourcesFetchedAt = now;
  orderSourcesPromise = fetch("/api/admin/order-sources", { cache: "no-store", headers: { "x-admin-request-scope": "reference-order-sources" } })
    .then(async (response) => { if (!response.ok) return null; const body = await response.json(); return Array.isArray(body.data) ? body.data as AdminOrderSourceOption[] : null; })
    .catch(() => null);
  return orderSourcesPromise;
}
