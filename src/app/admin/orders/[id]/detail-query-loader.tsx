"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { CircleAlert, FileQuestion } from "lucide-react";
import { AdminRequestError, adminLoadErrorMessage, adminRequest } from "@/app/admin/shared/admin-response";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminListState } from "../../ui/admin-list";
import type { OrderDetail } from "../detail/order-detail-query";
import { OrderDetailView } from "./order-detail-view";

export function OrderDetailQueryLoader({ orderId, ...view }: { orderId: string } & Omit<ComponentProps<typeof OrderDetailView>, "initial">) {
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [failure, setFailure] = useState<{ message: string; missing: boolean } | null>(null);

  const load = useCallback(() => adminRequest<OrderDetail | undefined>(`/api/admin/orders/${orderId}`, { cache: "no-store", headers: { "x-admin-request-scope": "order-detail" } }, "Could not load order.")
    .then((loaded) => loaded ? setDetail(loaded) : setFailure({ message: "Could not load order.", missing: false }))
    .catch((reason) => setFailure({ message: adminLoadErrorMessage(reason, "Order not found.", "Could not load order."), missing: reason instanceof AdminRequestError && reason.status === 404 })), [orderId]);
  useEffect(() => { void load(); }, [load]);

  if (failure) return (
    <main><AdminListState tone="blocked" icon={failure.missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={failure.message} text={failure.missing ? "It may have been deleted." : "Nothing was lost or changed."}>
      {!failure.missing && <AdminButton kind="main" onClick={() => { setFailure(null); void load(); }}>Try again</AdminButton>}
      <AdminButtonLink href="/admin/orders">Back to orders</AdminButtonLink>
    </AdminListState></main>
  );
  if (!detail) return <main className="ui-order-page"><p role="status">Loading the order</p></main>;
  return <OrderDetailView initial={detail} {...view} />;
}
