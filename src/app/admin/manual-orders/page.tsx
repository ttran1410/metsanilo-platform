import { ManualOrdersWorkspace } from "./manual-orders-workspace";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
export const dynamic = "force-dynamic";
export default async function ManualOrdersPage() { await adminContext(); if (!(await hasAdminPermission("orders.create"))) return <AdminRouteFrame permission="orders.create"><div /></AdminRouteFrame>; return <AdminRouteFrame permission="orders.create"><ManualOrdersWorkspace products={[]} loadInitialFromApi canSaveProfile={await hasAdminPermission("customers.write")} /></AdminRouteFrame>; }
