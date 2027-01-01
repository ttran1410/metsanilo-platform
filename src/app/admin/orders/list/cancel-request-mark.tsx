import { Clock } from "lucide-react";
import { asksToCancel } from "@/domain/order-transitions";
import { AdminBadge } from "../../ui/admin-controls";
import type { AdminOrder } from "../types/admin-order";

/** In the Orders list and on the boards, so nobody sends out berries that the customer asked to cancel (#1221). */
export const CancelRequestMark = ({ order }: { order: AdminOrder }) => asksToCancel(order) && <AdminBadge tone="needs" icon={<Clock aria-hidden="true" />}>Asks to cancel</AdminBadge>;
