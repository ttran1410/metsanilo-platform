import { isSupportedCalendarDate } from "@/lib/calendar-date";

export type AvailabilityAddress = {
  /** The chosen day; empty means today. The page shows its week. */
  startDate: string;
  productId: string;
  /** The plan form is open. The menu links to it. */
  plan: boolean;
  /** Asks to reopen the chosen day. The message after closing a day links to it. */
  reopen: boolean;
};

export function parseAvailabilityAddress(params: URLSearchParams): AvailabilityAddress {
  const startDate = params.get("startDate") ?? "";
  return { startDate: isSupportedCalendarDate(startDate) ? startDate : "", productId: params.get("productId") ?? "", plan: params.get("plan") === "1", reopen: params.get("reopen") === "1" };
}

export function availabilityUrl({ startDate, productId, plan, reopen }: Partial<AvailabilityAddress>) {
  const params = new URLSearchParams({ ...(startDate && { startDate }), ...(productId && { productId }), ...(plan && { plan: "1" }), ...(reopen && { reopen: "1" }) });
  return `/admin/availability${params.size ? `?${params}` : ""}`;
}
