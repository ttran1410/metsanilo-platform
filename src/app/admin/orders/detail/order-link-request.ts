import { useEffect, useState } from "react";
import type { CustomerLink } from "@/domain/order-links";
import { adminRequest } from "../../shared/admin-response";

const path = (orderId: string) => `/api/admin/orders/${orderId}/link`;
/** Gives the link, or makes it. Asking for a review also opens the form and starts the months again. The page can be left for another app meanwhile. */
export const getLink = (orderId: string, askForReview: boolean, signal?: AbortSignal) => adminRequest<CustomerLink>(path(orderId), { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ askForReview }), signal });
export const turnOffLink = (orderId: string) => adminRequest<CustomerLink>(path(orderId), { method: "DELETE" });

/** Writing to a customer must not wait longer for a link. */
const PATIENCE = 5000;

/**
 * The address of the order's page for a ready message (#1220). Undefined while the server is asked, and null when there is
 * none: the page is off, the link has ended, or the server does not answer. The message then goes without it, because it matters more.
 */
export function useLinkForMessage(orderId: string) {
  const [address, setAddress] = useState<string | null>();
  useEffect(() => {
    let current = true;
    getLink(orderId, false, AbortSignal.timeout(PATIENCE)).then(({ link }) => link.state === "OPEN" ? link.path : null).catch(() => null).then((found) => { if (current) setAddress(found); });
    return () => { current = false; };
  }, [orderId]);
  return address;
}
