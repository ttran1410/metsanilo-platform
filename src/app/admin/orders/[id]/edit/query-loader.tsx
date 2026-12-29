"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { CircleAlert } from "lucide-react";
import { adminLoadErrorMessage, adminRequest } from "@/app/admin/shared/admin-response";
import { AdminButtonLink } from "../../../ui/admin-controls";
import { AdminListState } from "../../../ui/admin-list";
import type { FormProduct } from "../../form/order-form-model";
import { OrderEditForm, type Order, type OrderMoveScope } from "./order-edit-view";

type EditData = { detail: { order: Order; paymentSummary?: { paidCents: number } }; products: FormProduct[]; moveScope?: OrderMoveScope; shopToday: string };
type Permissions = Pick<ComponentProps<typeof OrderEditForm>, "canOverrideDeliveryFee" | "canChangeItemPrice" | "canReadCustomers" | "canSaveProfile">;

export function OrderEditQueryLoader({ orderId, ...permissions }: { orderId: string } & Permissions) {
  /** `round` starts the form again after a load, also when the version is the same. */
  const [loaded, setLoaded] = useState<{ data: EditData; round: number } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => adminRequest<EditData | undefined>(`/api/admin/orders/${orderId}?view=edit`, { cache: "no-store", headers: { "x-admin-request-scope": "order-edit-detail" } }, "Could not load order.").then((data) => {
    if (!data) throw new Error("Could not load order.");
    setLoaded((old) => ({ data, round: (old?.round ?? 0) + 1 }));
  }), [orderId]);
  useEffect(() => {
    load().catch((reason) => setError(adminLoadErrorMessage(reason, "Order not found.", "Could not load order.")));
  }, [load]);

  if (error) return <main><AdminListState tone="blocked" icon={<CircleAlert aria-hidden="true" />} title={error} text="Nothing was lost or changed."><AdminButtonLink href="/admin/orders">Back to orders</AdminButtonLink></AdminListState></main>;
  if (!loaded) return <main className="ui-order-page"><p role="status">Loading the order</p></main>;
  const { detail, products, moveScope, shopToday } = loaded.data;
  // The berry and package it was sold with stay on offer, also when they are not sold any more.
  const onOffer = products.flatMap(({ product, packages }) => {
    const own = product.id === detail.order.productId;
    const offered = packages.filter(({ id, active }) => (active && product.active) || (own && (active || id === detail.order.packageId)));
    return offered.length > 0 ? [{ product, packages: offered }] : [];
  });
  return <OrderEditForm key={loaded.round} onLoadLatest={load} initial={detail.order} products={onOffer} hasRecordedPayment={(detail.paymentSummary?.paidCents ?? 0) > 0} moveScope={moveScope ?? null} shopToday={shopToday} {...permissions} />;
}
