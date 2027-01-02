import type { Meta, StoryObj } from "@storybook/react";
import type { AdminOrder } from "../orders/types/admin-order";
import { CustomerMessageRegion } from "../orders/detail/contact-customer";
import { OrdersListing } from "../orders/list/orders-listing";
import { shopToday } from "../shared/shop-location";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

const baseOrder: AdminOrder = {
  id: "story-order-1048", shopId: "story-shop", publicReference: "M-1048", idempotencyKey: "story-key-1048", idempotencyFingerprint: null,
  productId: "story-product", packageId: "story-package", customerId: null, seasonId: null, reportingAssignmentId: null,
  productNameFi: "Metsamustikka", productNameEn: "Wild blueberry", packageLabelFi: "1 litra", packageLabelEn: "1 litre",
  quantity: 1, volumeMl: 1000, itemSubtotalCents: 4800, deliveryFeeCents: 0, finalTotalCents: 4800,
  fulfillmentDate: shopToday(), fulfillmentMethod: "PICKUP", customerName: "Aino Korhonen", mobile: "+358 40 123 4567", email: "aino@example.com",
  streetAddress: null, postalCode: null, city: "Pori", pickupName: "Toriparkki", pickupAddress: "Pori", pickupInstructions: "Entrance B", pickupTime: "14:30",
  pickupLocationSnapshotJson: null, notes: null, facebookProfile: null, orderSource: "WEBSITE", entryPoint: null, historicalEntry: false, isTest: false,
  statusReason: null, contactedAt: null, contactedBy: null, contactChannel: null, cancelAskedAt: null, fulfillmentStartedAt: null, readyAt: null, dispatchedAt: null,
  completedAt: null, pickupConfirmedAt: null, pickupConfirmedBy: null, locale: "fi", status: "NEW", archived: false, archivedAt: null, archivedBy: null,
  version: 1, createdAt: "2026-08-20T10:00:00.000Z", updatedAt: "2026-08-20T10:00:00.000Z",
};

const products = [
  { id: "story-product", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" as const },
  { id: "story-lingonberry", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" as const },
];
const names = ["Aino Laine", "Mikko Koski", "Sari Niemi", "Jari Salo", "Helena Ranta", "Olli Virta", "Päivi Mäki", "Timo Lahti"];
const statuses = ["NEW", "NEW", "NEW", "CONFIRMED", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"] as const;
/** Short, long with line breaks, and one word that does not fit. */
const messages: Record<number, string> = { 0: "I will come at 17.30.", 3: "Hello!\nWe come from Rauma and may be late, so please keep the berries in the shade.\nMy brother can also fetch them: he has a red car.\nThank you!", 5: "Small bags, please.", 6: "Is there room for a trailer in the yard? We come with one and need to turn around before we leave again.", 7: `Ring the bell at the back door. ${"x".repeat(160)}` };
const orders: AdminOrder[] = names.map((customerName, index) => {
  const delivery = index % 3 === 1 || index === 7;
  const feeMissing = index === 1;
  return {
    ...baseOrder, id: `story-${index}`, publicReference: `R-${1001 + index}`, customerName, notes: messages[index] ?? null, status: statuses[index], volumeMl: 5000, productId: index % 2 ? "story-lingonberry" : "story-product", productNameEn: index % 2 ? "Lingonberry" : "Blueberry",
    fulfillmentMethod: delivery ? "DELIVERY" : "PICKUP", ...(delivery && { streetAddress: "Testikatu 1", postalCode: "28100" }), deliveryFeeCents: feeMissing ? null : delivery ? 800 : 0, finalTotalCents: feeMissing ? null : 4800 + (delivery ? 800 : 0),
    paidCents: index === 4 ? 5600 : 0, outstandingCents: feeMissing ? null : index === 4 ? 0 : 4800 + (delivery ? 800 : 0), paymentStatus: feeMissing ? "PENDING_FEE" : index === 4 ? "PAID" : "UNPAID", pendingIdentityReview: index === 2,
  };
});

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(all: AdminOrder[], { refuse = "" } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      const archived = new URLSearchParams(url.split("?")[1]).get("archived");
      const items = all.filter((order) => archived === "all" || order.archived === (archived === "true"));
      if (url.startsWith("/api/admin/orders/counts")) return Response.json({ data: { TODAY: items.length, NEEDS_CONFIRMATION: 3, IN_PROGRESS: 3, READY: 2, UNPAID: 6, ALL: items.length } });
      if (url.startsWith("/api/admin/orders/filters")) return Response.json({ data: { seasons: [] } });
      if (url.endsWith("/status")) return url.includes(refuse || "none") ? Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) : Response.json({ data: {} });
      if (url.startsWith("/api/admin/orders?")) return Response.json({ data: { items, total: items.length } });
      if (url.startsWith("/api/admin/")) return Response.json({ data: [] });
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const address = (query: Record<string, string>) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/orders", query } } });
const meta = {
  title: "Admin / Orders", component: OrdersListing,
  parameters: { layout: "fullscreen", ...address({}) },
  args: { products, canExport: true, canTransition: true, canUpdate: true, canDelete: true, canArchive: true, canRecordPayment: true, paymentMethods: ["MOBILEPAY", "CASH", "CARD"] },
  beforeEach: answerWith(orders),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /><CustomerMessageRegion /></>],
} satisfies Meta<typeof OrdersListing>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Today: Story = {};
export const WithPreview: Story = { parameters: address({ open: "story-0" }) };
export const FeeMissing: Story = { parameters: address({ open: "story-1" }) };
export const CustomerToChoose: Story = { parameters: address({ open: "story-2" }) };
export const SomeRefused: Story = { beforeEach: answerWith(orders, { refuse: "story-0" }) };
export const AllOrders: Story = { beforeEach: answerWith([...orders, ...orders.slice(4, 6).map((order): AdminOrder => ({ ...order, id: `${order.id}-old`, publicReference: `${order.publicReference}-A`, status: "PICKED_UP", archived: true }))]), parameters: address({ view: "ALL" }) };
export const NothingToConfirm: Story = { beforeEach: answerWith([]), parameters: address({ view: "NEEDS_CONFIRMATION" }) };
export const ViewOnly: Story = { args: { canExport: false, canTransition: false, canUpdate: false, canDelete: false, canArchive: false, canRecordPayment: false } };
export const Packing: Story = { parameters: address({ mode: "KANBAN" }) };
export const PickupDesk: Story = { parameters: address({ mode: "TERMINAL" }) };
export const Deliveries: Story = { parameters: address({ mode: "DELIVERIES" }) };
