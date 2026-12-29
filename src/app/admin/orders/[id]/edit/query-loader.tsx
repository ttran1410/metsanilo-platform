"use client";

import { useCallback, useEffect, useState } from "react";
import { adminLoadErrorMessage, adminRequest } from "@/app/admin/shared/admin-response";
import { OrderEditForm, type AvailabilityItem, type Order, type OrderMoveScope, type PausedHarvest, type Product } from "./order-edit-view";

type EditData = { detail: { order: Order; paymentSummary?: { paidCents: number } }; products: Product[]; availabilityList: AvailabilityItem[]; moveScope?: OrderMoveScope; pausedHarvests?: PausedHarvest[]; shopToday: string };

export function OrderEditQueryLoader({ orderId, canOverrideDeliveryFee, canChangeItemPrice }: { orderId: string; canOverrideDeliveryFee: boolean; canChangeItemPrice: boolean }) {
  const [data, setData] = useState<EditData | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => adminRequest<EditData | undefined>(`/api/admin/orders/${orderId}?view=edit`, { cache: "no-store", headers: { "x-admin-request-scope": "order-edit-detail" } }, "Could not load order.").then((loaded) => {
    if (!loaded) throw new Error("Could not load order.");
    setData(loaded);
  }), [orderId]);
  useEffect(() => {
    load().catch((reason) => setError(adminLoadErrorMessage(reason, "Order not found.", "Could not load order.")));
  }, [load]);

  if (error) return <p className="card" role="alert">{error}</p>;
  if (!data) return <p className="card" role="status">Loading order...</p>;
  return <OrderEditForm key={data.detail.order.version} onLoadLatest={load} initial={data.detail.order} products={data.products} availabilityList={data.availabilityList} hasRecordedPayment={(data.detail.paymentSummary?.paidCents ?? 0) > 0} canOverrideDeliveryFee={canOverrideDeliveryFee} canChangeItemPrice={canChangeItemPrice} moveScope={data.moveScope ?? null} pausedHarvests={data.pausedHarvests} shopToday={data.shopToday} />;
}
