import { db } from "@/db/client";
import { getCustomerProfile } from "@/domain/customers";
import { findWebShopPause } from "@/domain/order-day-check";
import { listManagerProducts } from "@/domain/products";
import { env } from "@/lib/env";
import { NewOrder } from "../orders/form/new-order-form";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { formProducts } from "./form-products";

export const dynamic = "force-dynamic";

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ customer?: string | string[] }> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("orders.create"))) return <AdminRouteFrame permission="orders.create" title="New order">{null}</AdminRouteFrame>;
  const canReadOrders = await hasAdminPermission("orders.read");
  const canSearchCustomers = await hasAdminPermission("customers.read");
  const { customer: customerId } = await searchParams;
  const profile = canSearchCustomers && typeof customerId === "string" ? await getCustomerProfile(db(), customerId) : null;
  return (
    <AdminRouteFrame permission="orders.create" title="New order" back={canReadOrders ? { href: "/admin/orders", label: "Back to orders" } : { href: "/admin", label: "Back" }}>
      <NewOrder
        products={formProducts(await listManagerProducts(db(), undefined, actor.shopId), { onSaleOnly: true })}
        timezone={env().SHOP_TIMEZONE}
        webShopPause={await findWebShopPause(db(), actor.shopId)}
        forCustomer={profile && !profile.anonymized ? { ...profile.customer, metrics: { ...profile.metrics, preferredMethod: profile.metrics.preferredMethod === "DELIVERY" ? "DELIVERY" : "PICKUP" } } : undefined}
        canSearchCustomers={canSearchCustomers}
        canSaveProfile={await hasAdminPermission("customers.write")}
        canChangePrice={await hasAdminPermission("orders.pricing")}
        canOverrideClosedDay={await hasAdminPermission("orders.override_closed_date")}
        canConfirm={await hasAdminPermission("orders.transition")}
        canReadProducts={await hasAdminPermission("catalog.product.read")}
        canReadOrders={canReadOrders}
      />
    </AdminRouteFrame>
  );
}
