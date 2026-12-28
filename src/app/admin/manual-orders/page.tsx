import { ManualOrdersWorkspace } from "./manual-orders-workspace";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { env } from "@/lib/env";
export const dynamic = "force-dynamic";
export default async function ManualOrdersPage({ searchParams }: { searchParams: Promise<{ created?: string }> }) { await adminContext(); if (!(await hasAdminPermission("orders.create"))) return <AdminRouteFrame permission="orders.create"><div /></AdminRouteFrame>; return <AdminRouteFrame permission="orders.create"><ManualOrdersWorkspace key={(await searchParams).created ?? ""} products={[]} loadInitialFromApi canSaveProfile={await hasAdminPermission("customers.write")} canOverrideClosedDay={await hasAdminPermission("orders.override_closed_date")} canReadOrders={await hasAdminPermission("orders.read")} canReadProducts={await hasAdminPermission("catalog.product.read")} canRecordPayment={await hasAdminPermission("orders.payment.write")} timezone={env().SHOP_TIMEZONE} /></AdminRouteFrame>; }
