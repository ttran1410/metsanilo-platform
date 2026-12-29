"use client";

import { useSearchParams } from "next/navigation";
import { ordersTitle } from "./orders-url-state";

/** The page's heading follows the view, which changes without a new page. */
export function OrdersTitle({ canReadPayments }: { canReadPayments: boolean }) {
  return ordersTitle(useSearchParams(), canReadPayments);
}
