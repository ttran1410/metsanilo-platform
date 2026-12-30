"use client";

import type { ReactNode } from "react";
import { todayInTimezone } from "@/lib/format";

/**
 * The shop's time zone for everything the admin shows (#1157). The page frame sets it from the database before anything
 * inside it renders. It is not React state, because plain functions such as `orderMoment` read it too. One deployment
 * serves one shop, so requests on the same server never need different ones.
 */
let timezone: string | null = null;

export function setShopTimezone(next: string) {
  timezone = next;
}

export function shopTimezone() {
  if (!timezone) throw new Error("The shop's time zone is not set. Only pages inside AdminRouteFrame can show dates.");
  return timezone;
}

export const shopToday = () => todayInTimezone(shopTimezone());

export function ShopLocation({ timezone: next, children }: { timezone: string; children: ReactNode }) {
  setShopTimezone(next);
  return children;
}
