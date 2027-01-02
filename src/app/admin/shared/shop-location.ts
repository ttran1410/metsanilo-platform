"use client";

import type { ReactNode } from "react";
import type { ShopLocation as Location } from "@/domain/shop-location";
import { todayInTimezone } from "@/lib/format";

/**
 * Where the shop is, for everything the admin shows and for its forms (#1157). The page frame sets it from the database
 * before anything inside it renders. It is not React state, because plain functions such as `orderMoment` read it too.
 * One deployment serves one shop, so requests on the same server never need different ones.
 */
let location: Location | null = null;

export function setShopLocation(next: Location) {
  location = next;
}

function shopLocation() {
  if (!location) throw new Error("The shop's location is not set. Only pages inside AdminRouteFrame can show dates and forms.");
  return location;
}

export const shopTimezone = () => shopLocation().timezone;
export const shopToday = () => todayInTimezone(shopTimezone());
/** The country of a phone number without a code. */
export const shopCountry = () => shopLocation().country;
/** The shop's own number; empty for none. */
export const shopPhone = () => shopLocation().phone ?? "";
/** Filled in on a new delivery; empty for none. */
export const usualCity = () => shopLocation().usualCity;

export function ShopLocation({ location: next, children }: { location: Location; children: ReactNode }) {
  setShopLocation(next);
  return children;
}
