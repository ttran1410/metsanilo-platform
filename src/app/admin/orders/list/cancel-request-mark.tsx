import { Clock } from "lucide-react";
import { asksToCancel } from "@/domain/order-transitions";
import { AdminBadge, AdminTooltip } from "../../ui/admin-controls";
import type { AdminOrder } from "../types/admin-order";

const ASKS = "Asks to cancel";

/** So nobody sends out berries that the customer asked to cancel (#1221). `small` is for the table, where the words leave no room for the name. */
export function CancelRequestMark({ order, small = false }: { order: AdminOrder; small?: boolean }) {
  if (!asksToCancel(order)) return null;
  if (small) return <AdminTooltip text={ASKS} namesControl><span className="ui-order-check" role="img" aria-label={ASKS} tabIndex={0}><Clock aria-hidden="true" /></span></AdminTooltip>;
  return <AdminBadge tone="needs" icon={<Clock aria-hidden="true" />}>{ASKS}</AdminBadge>;
}
