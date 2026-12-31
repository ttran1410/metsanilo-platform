import { db } from "@/db/client";
import { listPaymentMethods } from "@/domain/payment-methods";
import { listManagerProducts } from "@/domain/products";
import { PastOrder } from "../../orders/form/past-order-form";
import { adminContext, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { formProducts } from "../form-products";

export const dynamic = "force-dynamic";

export default async function PastOrderPage() {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("orders.create"))) return <AdminRouteFrame permission="orders.create" title="Record a past order">{null}</AdminRouteFrame>;
  return (
    <AdminRouteFrame permission="orders.create" title="Record a past order" back={{ href: "/admin/manual-orders", label: "Back to new order" }}>
      <PastOrder
        products={formProducts(await listManagerProducts(db(), undefined, actor.shopId), { onSaleOnly: false })}
        paymentMethods={(await listPaymentMethods(db())).filter(({ enabled }) => enabled).map(({ method }) => method)}
        canSearchCustomers={await hasAdminPermission("customers.read")}
        canChangeCustomers={await hasAdminPermission("customers.write")}
        canReadOrders={await hasAdminPermission("orders.read")}
        canRecordPayment={await hasAdminPermission("orders.payment.write")}
      />
    </AdminRouteFrame>
  );
}
