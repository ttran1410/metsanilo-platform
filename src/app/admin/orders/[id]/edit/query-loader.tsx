"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { adminRequest } from "@/app/admin/shared/admin-response";
import { describeLoadFailure, ORDER_LOAD_FAILED, OrderEditLoading, OrderLoadFailed, type OrderLoadFailure } from "../../detail/order-load-states";
import type { FormProduct } from "../../form/order-form-model";
import { OrderEditForm, type Order, type OrderMoveScope } from "./order-edit-view";

type EditData = { detail: { order: Order; paymentSummary?: { paidCents: number; refundedCents: number } }; products: FormProduct[]; moveScope?: OrderMoveScope; shopToday: string };
type Permissions = Pick<ComponentProps<typeof OrderEditForm>, "canOverrideDeliveryFee" | "canChangeItemPrice" | "canReadCustomers" | "canSaveProfile">;

export function OrderEditQueryLoader({ orderId, ...permissions }: { orderId: string } & Permissions) {
  /** `round` starts the form again after a load, also when the version is the same. */
  const [loaded, setLoaded] = useState<{ data: EditData; round: number } | null>(null);
  const [failure, setFailure] = useState<OrderLoadFailure | null>(null);

  const load = useCallback(() => adminRequest<EditData | undefined>(`/api/admin/orders/${orderId}?view=edit`, { cache: "no-store", headers: { "x-admin-request-scope": "order-edit-detail" } }, ORDER_LOAD_FAILED).then((data) => {
    if (!data) throw new Error(ORDER_LOAD_FAILED);
    setLoaded((old) => ({ data, round: (old?.round ?? 0) + 1 }));
  }), [orderId]);
  const start = useCallback(() => load().catch((reason) => setFailure(describeLoadFailure(reason))), [load]);
  useEffect(() => { void start(); }, [start]);

  if (failure) return <OrderLoadFailed page="Edit order" failure={failure} onRetry={() => { setFailure(null); void start(); }} />;
  if (!loaded) return <OrderEditLoading />;
  const { detail, products, moveScope, shopToday } = loaded.data;
  // The berry and package it was sold with stay on offer, also when they are not sold any more.
  const onOffer = products.flatMap(({ product, packages }) => {
    const own = product.id === detail.order.productId;
    const offered = packages.filter(({ id, active }) => (active && product.active) || (own && (active || id === detail.order.packageId)));
    return offered.length > 0 ? [{ product, packages: offered }] : [];
  });
  return <OrderEditForm key={loaded.round} onLoadLatest={load} initial={detail.order} products={onOffer} hasRecordedPayment={(detail.paymentSummary?.paidCents ?? 0) > 0} heldCents={(detail.paymentSummary?.paidCents ?? 0) - (detail.paymentSummary?.refundedCents ?? 0)} moveScope={moveScope ?? null} shopToday={shopToday} {...permissions} />;
}
