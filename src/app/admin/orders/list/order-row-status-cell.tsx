import Link from "next/link";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { AdminStatusBadge } from "../../presentation";
import type { AdminOrder } from "../types/admin-order";

export function OrderRowStatusCell({ order }: { order: AdminOrder }) {
  return <td data-label="Status" className="p-3"><div className="flex flex-col items-start gap-1"><AdminStatusBadge status={order.status} />{order.pendingIdentityReview && !isClosedOrderStatus(order.status) && <Link className="text-primary text-xs underline" href={`/admin/orders/${order.id}`}>Identity review</Link>}{order.archived && <span className="text-[10px] font-bold text-purple-900 bg-purple-100 px-1.5 py-0.2 rounded border border-purple-300">Archived</span>}</div></td>;
}
