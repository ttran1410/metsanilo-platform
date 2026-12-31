import { db } from "@/db/client";
import { listManagerProducts } from "@/domain/products";
import { formProducts } from "../manual-orders/form-products";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { InboxWorkspace } from "./inbox-workspace";

export const dynamic = "force-dynamic";

/** Conversations with customers (#1203). */
export default async function InboxPage() {
  const { actor } = await adminContext();
  const canRead = await hasAdminPermission("inbox.read");
  // Only what "Add to waiting list" needs (#1207).
  const products = canRead && await hasAdminPermission("waiting_list.write") && await hasAdminPermission("inbox.reply") ? formProducts(await listManagerProducts(db(), undefined, actor.shopId), { onSaleOnly: true }) : [];
  return <AdminRouteFrame permission="inbox.read" title="Inbox"><InboxWorkspace me={{ id: actor.id, name: actor.displayName }} canCreateOrders={await hasAdminPermission("orders.create")} products={products} /></AdminRouteFrame>;
}
