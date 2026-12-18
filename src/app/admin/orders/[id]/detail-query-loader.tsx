"use client";

import { useEffect, useState } from "react";
import type { OrderDetailCapabilities } from "../detail/order-detail-capabilities";
import { OrderDetailView } from "./order-detail-view";

export function OrderDetailQueryLoader({ orderId, initialNotice, capabilities, canResolveIdentity }: { orderId: string; initialNotice?: string; capabilities: OrderDetailCapabilities; canResolveIdentity?: boolean }) {
  const [detail, setDetail] = useState<Parameters<typeof OrderDetailView>[0]["initial"] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/admin/orders/${orderId}`, { cache: "no-store", headers: { "x-admin-request-scope": "order-detail" } })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => body?.data ? setDetail(body.data) : setError("Order not found."))
      .catch(() => setError("Could not load order."));
  }, [orderId]);

  if (error) return <p className="card" role="alert">{error}</p>;
  if (!detail) return <p className="card" role="status">Loading order...</p>;
  return <OrderDetailView initial={detail} initialNotice={initialNotice} capabilities={capabilities} canResolveIdentity={canResolveIdentity} />;
}
