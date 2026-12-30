"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { adminRequest } from "@/app/admin/shared/admin-response";
import type { OrderDetail } from "../detail/order-detail-query";
import { describeLoadFailure, ORDER_LOAD_FAILED, OrderLoadFailed, OrderPageLoading, type OrderLoadFailure } from "../detail/order-load-states";
import { OrderDetailView } from "./order-detail-view";

export function OrderDetailQueryLoader({ orderId, ...view }: { orderId: string } & Omit<ComponentProps<typeof OrderDetailView>, "initial">) {
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [failure, setFailure] = useState<OrderLoadFailure | null>(null);

  const load = useCallback(() => adminRequest<OrderDetail | undefined>(`/api/admin/orders/${orderId}`, { cache: "no-store", headers: { "x-admin-request-scope": "order-detail" } }, ORDER_LOAD_FAILED)
    .then((loaded) => loaded ? setDetail(loaded) : setFailure({ message: ORDER_LOAD_FAILED, missing: false }))
    .catch((reason) => setFailure(describeLoadFailure(reason))), [orderId]);
  useEffect(() => { void load(); }, [load]);

  if (failure) return <OrderLoadFailed page="Order" failure={failure} onRetry={() => { setFailure(null); void load(); }} />;
  if (!detail) return <OrderPageLoading />;
  return <OrderDetailView initial={detail} {...view} />;
}
