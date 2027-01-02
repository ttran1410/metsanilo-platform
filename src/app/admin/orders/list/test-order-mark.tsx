import { FlaskConical } from "lucide-react";
import { AdminBadge } from "../../ui/admin-controls";

/** So nobody packs or counts an order that an admin made to try the shop (#1509). */
export function TestOrderMark({ order }: { order: { isTest: boolean } }) {
  return order.isTest && <AdminBadge tone="new" icon={<FlaskConical aria-hidden="true" />}>TEST</AdminBadge>;
}
