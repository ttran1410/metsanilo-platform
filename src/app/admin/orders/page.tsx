import { db } from "@/db/client";
import { findCreatedOrder } from "@/domain/orders";
import { listPaymentMethods } from "@/domain/payment-methods";
import { listProductLabels } from "@/domain/products";
import { OrdersListing } from "../orders/list/orders-listing";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { OrdersTitle } from "./list/orders-title";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function OrdersPage({ searchParams }: { searchParams?: Promise<{ created?: string | string[] }> }) {
  const { actor } = await adminContext();
  if (!await hasAdminPermission("orders.read")) return <AdminRouteFrame permission="orders.read" title="Orders">{null}</AdminRouteFrame>;
  const created = (await searchParams)?.created;
  const canRecordPayment = await hasAdminPermission("orders.payment.write");
  const canReadPayments = canRecordPayment || await hasAdminPermission("orders.payment.read");
  return (
    <AdminRouteFrame permission="orders.read" title="Orders" heading={<OrdersTitle canReadPayments={canReadPayments} />}>
      <OrdersListing
        createdOrder={typeof created === "string" ? await findCreatedOrder(db(), created) : undefined}
        products={await listProductLabels(db(), actor.shopId)}
        paymentMethods={canRecordPayment ? (await listPaymentMethods(db())).filter(({ enabled }) => enabled).map(({ method }) => method) : []}
        canExport={await hasAdminPermission("orders.export")}
        canTransition={await hasAdminPermission("orders.transition")}
        canRecordPayment={canRecordPayment}
        canReadPayments={canReadPayments}
        canUpdate={await hasAdminPermission("orders.update")}
        canDelete={await hasAdminPermission("orders.delete")}
        canArchive={await hasAdminPermission("orders.archive")}
      />
    </AdminRouteFrame>
  );
}
