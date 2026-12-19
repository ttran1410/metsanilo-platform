"use client";

import { useEffect, useState } from "react";
import { adminLoadErrorMessage, adminRequest } from "@/app/admin/shared/admin-response";
import type { OrderDetailCapabilities } from "../detail/order-detail-capabilities";
import { OrderDetailView } from "./order-detail-view";

export function OrderDetailQueryLoader({ orderId, initialNotice, capabilities, canResolveIdentity }: { orderId: string; initialNotice?: string; capabilities: OrderDetailCapabilities; canResolveIdentity?: boolean }) {
  const [detail, setDetail] = useState<Parameters<typeof OrderDetailView>[0]["initial"] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    adminRequest(`/api/admin/orders/${orderId}`, { cache: "no-store", headers: { "x-admin-request-scope": "order-detail" } }, "Could not load order.")
      .then((loaded) => loaded ? setDetail(loaded) : setError("Could not load order."))
      .catch((reason) => setError(adminLoadErrorMessage(reason, "Order not found.", "Could not load order.")));
  }, [orderId]);

  if (error) return <p className="card" role="alert">{error}</p>;
  if (!detail) return <p className="card" role="status">Loading order...</p>;
  return <OrderDetailView initial={detail} initialNotice={initialNotice} capabilities={capabilities} canResolveIdentity={canResolveIdentity} />;
}
