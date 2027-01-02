import { db } from "@/db/client";
import { getAdminSettings } from "@/domain/admin-settings-actions";
import { listManagerProducts, listProductLabels } from "@/domain/products";
import { formProducts } from "../manual-orders/form-products";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { WaitingListWorkspace } from "./waiting-list-workspace";

export const dynamic = "force-dynamic";

/** The waiting list, under Orders (#1197). */
export default async function WaitingListPage() {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("waiting_list.read"))) return <AdminRouteFrame permission="waiting_list.read" title="Waiting list">{null}</AdminRouteFrame>;
  const canWrite = await hasAdminPermission("waiting_list.write");
  const { waitingListVisible } = await getAdminSettings(db(), { actor, shop: { id: actor.shopId } });
  return (
    <AdminRouteFrame permission="waiting_list.read" title="Waiting list">
      <WaitingListWorkspace
        products={await listProductLabels(db(), actor.shopId)}
        formProducts={canWrite ? formProducts(await listManagerProducts(db(), undefined, actor.shopId), { onSaleOnly: true }) : []}
        offInShop={!waitingListVisible}
        permissions={{ canWrite, canCreateOrders: await hasAdminPermission("orders.create"), canReadOrders: await hasAdminPermission("orders.read"), canReadCustomers: await hasAdminPermission("customers.read"), canReply: await hasAdminPermission("inbox.reply") }}
      />
    </AdminRouteFrame>
  );
}
