import { db } from "@/db/client";
import { getCustomerProfile } from "@/domain/customers";
import { orderStart } from "@/domain/inbox/order-start";
import { withConversations } from "@/domain/inbox/views";
import { findWebShopPause } from "@/domain/order-day-check";
import { listManagerProducts } from "@/domain/products";
import { getWaitingPlace } from "@/domain/waiting-list";
import { conversationHref } from "../inbox/url-state";
import { NewOrder } from "../orders/form/new-order-form";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { formProducts } from "./form-products";

export const dynamic = "force-dynamic";

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ customer?: string | string[]; waiting?: string | string[]; conversation?: string | string[] }> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("orders.create"))) return <AdminRouteFrame permission="orders.create" title="New order">{null}</AdminRouteFrame>;
  const canReadOrders = await hasAdminPermission("orders.read");
  const canSearchCustomers = await hasAdminPermission("customers.read");
  const { customer: askedCustomer, waiting: waitingId, conversation: conversationId } = await searchParams;
  const context = { actor, shop: { id: actor.shopId } };
  // "Make the order" from the waiting list (#1197). A place that is gone, closed or unreadable opens an empty form.
  const place = typeof waitingId === "string" && await hasAdminPermission("waiting_list.write")
    ? await getWaitingPlace(db(), context, waitingId).then((found) => found.view === "archive" ? null : found).catch(() => null)
    : null;
  const canAnswer = await hasAdminPermission("inbox.read") && await hasAdminPermission("inbox.reply");
  // A place brings its own conversation (#1207), whatever the address says. Without the rights the order only closes the place.
  const talkId = !canAnswer ? null : place ? (await withConversations(db(), context, [place], { canReadCustomers: false }))[0].conversation.linked?.id : conversationId;
  // "New order" in a conversation (#1204). One that is gone or cannot be answered opens an empty form.
  const talk = typeof talkId === "string" ? await orderStart(db(), context, talkId, canSearchCustomers, place).catch(() => null) : null;
  const customerId = talk ? talk.customerId : askedCustomer;
  const profile = canSearchCustomers && typeof customerId === "string" ? await getCustomerProfile(db(), customerId) : null;
  const fromWaiting = place ? { id: place.id, version: place.version, productId: place.productId, packageId: place.packageId, quantity: place.quantity, requestedMl: place.requestedMl, fulfillmentDate: place.fulfillmentDate ?? place.suggestedDate, name: place.name, phone: place.phone, language: place.language, source: place.source } : undefined;
  const fromConversation = talk ? { ...talk, userId: actor.id } : undefined;
  const back = fromConversation && (!fromWaiting || conversationId === fromConversation.id) ? { href: conversationHref(fromConversation.id), label: "Back to the conversation" } : fromWaiting ? { href: `/admin/waiting-list?open=${encodeURIComponent(fromWaiting.id)}`, label: "Back to the waiting list" } : canReadOrders ? { href: "/admin/orders", label: "Back to orders" } : { href: "/admin", label: "Back" };
  return (
    <AdminRouteFrame permission="orders.create" title="New order" back={back}>
      <NewOrder
        products={formProducts(await listManagerProducts(db(), undefined, actor.shopId), { onSaleOnly: true })}
        webShopPause={await findWebShopPause(db(), actor.shopId)}
        forCustomer={profile && !profile.anonymized ? { ...profile.customer, metrics: { ...profile.metrics, preferredMethod: profile.metrics.preferredMethod === "DELIVERY" ? "DELIVERY" : "PICKUP" } } : undefined}
        canSearchCustomers={canSearchCustomers}
        canSaveProfile={await hasAdminPermission("customers.write")}
        canChangePrice={await hasAdminPermission("orders.pricing")}
        canOverrideClosedDay={await hasAdminPermission("orders.override_closed_date")}
        canConfirm={await hasAdminPermission("orders.transition")}
        canReadProducts={await hasAdminPermission("catalog.product.read")}
        canReadOrders={canReadOrders}
        canMakeTest={actor.role === "ADMIN"}
        fromWaiting={fromWaiting}
        fromConversation={fromConversation}
        cancelHref={fromConversation ? back.href : undefined}
      />
    </AdminRouteFrame>
  );
}
