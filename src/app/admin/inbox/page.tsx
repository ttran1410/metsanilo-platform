import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { InboxWorkspace } from "./inbox-workspace";

export const dynamic = "force-dynamic";

/** Conversations with customers (#1203). */
export default async function InboxPage() {
  const { actor } = await adminContext();
  return <AdminRouteFrame permission="inbox.read" title="Inbox"><InboxWorkspace me={{ id: actor.id, name: actor.displayName }} canCreateOrders={await hasAdminPermission("orders.create")} /></AdminRouteFrame>;
}
