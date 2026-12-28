import { db } from "@/db/client";
import { findCreatedOrder } from "@/domain/orders";
import { OrdersListing, type OrdersView } from "../orders/list/orders-listing";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminMenuVisit } from "../shared/menu-visit";
import { AdminRouteFrame } from "../route-frame";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function OrdersPage({ searchParams }: { searchParams?: Promise<{ view?: string; status?: string; created?: string | string[] }> }) {
  await adminContext();
  const allowed = await hasAdminPermission("orders.read");
  if (!allowed) return <AdminRouteFrame><main className="shell py-10"><p className="card" role="alert">You do not have access to orders.</p></main></AdminRouteFrame>;
  const query = await searchParams;
  const requestedView = query?.view?.toUpperCase();
  const validViews = new Set<OrdersView>(["TRIAGE", "IDENTITY_REVIEW", "ALL", "TODAY", "NEEDS_CONFIRMATION", "PICKUP_TODAY", "DELIVERY_TODAY", "UNPAID", "ARCHIVED"]);
  const initialView = validViews.has(requestedView as OrdersView) ? requestedView as OrdersView : undefined;
  const canRecordPayment = await hasAdminPermission("orders.payment.write");
  return (
    <AdminRouteFrame>
      <AdminMenuVisit><OrdersListing
        key={`${initialView ?? "TODAY"}:${query?.status?.toUpperCase() ?? "ALL"}`}
        loadInitialFromApi
        initialView={initialView}
        initialStatus={query?.status?.toUpperCase() ?? "ALL"}
        createdOrder={typeof query?.created === "string" ? await findCreatedOrder(db(), query.created) : undefined}
        canExport={await hasAdminPermission("orders.export")}
        canTransition={await hasAdminPermission("orders.transition")}
        canRecordPayment={canRecordPayment}
        canReadPayments={canRecordPayment || await hasAdminPermission("orders.payment.read")}
        canUpdate={await hasAdminPermission("orders.update")}
        canDelete={await hasAdminPermission("orders.delete")}
        canArchive={await hasAdminPermission("orders.archive")}
        canReadCustomers={await hasAdminPermission("customers.read")}
      /></AdminMenuVisit>
    </AdminRouteFrame>
  );
}
