import { formatAdminMoney } from "../../presentation";
import { isCapacityReleasingStatus } from "@/domain/order-transitions";
import { NOTHING_OWED_LABEL } from "../detail/order-detail-capabilities";
import { formatOrderSourceBadge } from "./order-row-summary-utils";
import type { AdminOrder } from "../types/admin-order";

const PAYMENT_STATUS_LABELS: Record<string, string> = { PAID: "Paid", UNPAID: "Unpaid", PENDING_FEE: "Fee pending", PARTIALLY_REFUNDED: "Partly refunded", REFUNDED: "Refunded" };
const PAYMENT_STATUS_TONES: Record<string, string> = { PAID: "text-emerald-700", UNPAID: "text-amber-800", PENDING_FEE: "text-amber-800" };

export function OrderRowSummaryCells({ order }: { order: AdminOrder }) {
  // The list leaves out payment status without payment access (#455), so the cell shows the total only.
  const paymentStatus = order.paymentStatus;
  const hasPaymentStatus = paymentStatus !== undefined;
  const nothingOwed = paymentStatus === "UNPAID" && isCapacityReleasingStatus(order.status);
  const isDelivery = order.fulfillmentMethod === "DELIVERY";
  const mapsUrl = isDelivery ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent((order.streetAddress ? `${order.streetAddress}, ` : "") + (order.city || "Pori") + ", Finland")}` : null;
  return <>
    <td data-label="Fulfillment" className="p-3"><span className="font-bold block text-ink">{isDelivery ? "Delivery" : "Pickup"}</span><span className="muted text-[11px] block">{order.fulfillmentDate}</span>{mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="text-[10px] font-bold text-blue-700 hover:underline inline-flex items-center gap-1 mt-0.5">Open route</a>}</td>
    <td data-label="Source" className="p-3">{formatOrderSourceBadge(order)}</td>
    <td data-label="Order" className="p-3"><span className="font-bold text-ink block">{order.packageLabelFi}</span><span className="muted text-[11px] block font-mono">{(order.volumeMl / 1000).toFixed(1)} L</span></td>
    <td data-label={hasPaymentStatus ? "Payment" : "Total"} className="p-3"><span className={`font-bold block ${(paymentStatus && !nothingOwed && PAYMENT_STATUS_TONES[paymentStatus]) || "text-ink"}`}>{formatAdminMoney(order.finalTotalCents ?? order.itemSubtotalCents)}</span>{paymentStatus !== undefined && <span className="muted text-[11px] block">{nothingOwed ? NOTHING_OWED_LABEL : PAYMENT_STATUS_LABELS[paymentStatus] ?? paymentStatus}</span>}</td>
  </>;
}
