import type { Meta, StoryObj } from "@storybook/react";
import { OrderDetailView } from "../orders/[id]/order-detail-view";
import type { OrderDetail, OrderDetailOrder } from "../orders/detail/order-detail-query";
import { OrderEditLoading, OrderLoadFailed, OrderPageLoading } from "../orders/detail/order-load-states";
import { shopToday } from "../shared/shop-location";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const delivery = { fulfillmentMethod: "DELIVERY", deliveryFeeCents: 800, finalTotalCents: 4800, streetAddress: "Testikatu 4", postalCode: "28100", city: "Pori" } as const;

function detail(order: Partial<OrderDetailOrder>, more: Partial<OrderDetail> = {}): OrderDetail {
  const full = {
    id: "story-order", publicReference: "R-1001", version: 1, customerId: "story-customer", customerName: "Aino Laine", mobile: "+358401234567", email: "aino@example.com", facebookProfile: null,
    productId: "story-product", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 litraa", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000,
    itemSubtotalCents: 4000, deliveryFeeCents: 0, finalTotalCents: 4000, fulfillmentDate: shopToday(), fulfillmentMethod: "PICKUP", pickupName: "Pickup point", pickupAddress: "Testikatu 1", pickupTime: "20:00",
    streetAddress: null, postalCode: null, city: null, orderSource: "PHONE", statusReason: null, createdAt: minutesAgo(5), updatedAt: minutesAgo(5), ...order,
  } as OrderDetailOrder;
  const total = full.finalTotalCents;
  return {
    order: full, audit: [], customerLink: { link: { state: "NONE" }, review: null, reviewRejected: false, cannotAsk: "PAGE_OFF" }, payments: [], paymentMethods: ["MOBILEPAY", "CASH", "CARD"], customerHistory: { ordersBefore: 3, usually: "PICKUP" },
    notes: [{ id: "story-note", body: "Will come after 17.00. Call first.", actor: "story-user", actorName: "Shop admin", createdAt: minutesAgo(4) }],
    paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: total ?? 0, toReturnCents: 0, status: total === null ? "PENDING_FEE" : "UNPAID" }, ...more,
  };
}

const all = { canUpdate: true, canTransition: true, canRecordPayment: true, canRecordRefund: true, canOverrideRefundWindow: true, canDelete: true, canOverrideDeliveryFee: true, canChangeItemPrice: true };
const none = { canUpdate: false, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };

const meta = {
  title: "Admin / Order page", component: OrderDetailView,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/orders/story-order" } } },
  args: { initial: detail({ status: "CONFIRMED" }), capabilities: all, canChangeCustomers: true, canReadCustomers: true, products: [{ id: "story-product", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" }] },
  // Storybook has no server: every change is refused, so the dialogs show their failure.
  beforeEach: () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).startsWith("/api/admin/")) return original(input, init);
      return init?.method && init.method !== "GET" ? Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) : Response.json({ data: [] });
    };
    return () => { window.fetch = original; };
  },
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><h1><AdminHeadingSlot /></h1><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof OrderDetailView>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Confirmed: Story = {};
export const MessageFromCustomer: Story = { args: { initial: detail({ status: "NEW", orderSource: "WEBSITE", notes: "Hello!\nI will come at 17.30, or my brother does: he has a red car.\n\nThank you!" }) } };
export const WaitingForConfirmation: Story = { args: { initial: detail({ status: "NEW", createdAt: minutesAgo(40) }) } };
export const WhoIsOrdering: Story = { args: { initial: detail({ status: "NEW" }, { identityReview: { reason: "ANOTHER_NAME", candidateIdsJson: "[]" }, whoOrders: { kind: "OWNER", customer: { id: "story-customer", name: "Matti Virtanen", version: 1, orders: 14 }, fields: ["mobile"], emptied: ["mobile"] } }) } };
export const ReadyToHandOver: Story = { args: { initial: detail({ status: "READY" }) } };
export const FeeMissing: Story = { args: { initial: detail({ ...delivery, status: "READY", deliveryFeeCents: null, finalTotalCents: null }) } };
export const Complete: Story = { args: { initial: detail({ status: "PICKED_UP", completedAt: minutesAgo(1) }, { paymentSummary: { paidCents: 4000, refundedCents: 0, outstandingCents: 0, toReturnCents: 0, status: "PAID" }, payments: [{ id: "story-payment", amountCents: 4000, method: "MOBILEPAY", kind: "PAYMENT", recordedAt: minutesAgo(1) }] }) } };
export const Cancelled: Story = { args: { initial: detail({ status: "CANCELLED", statusReason: "Found berries elsewhere", completedAt: minutesAgo(1) }) } };
export const MoneyToReturn: Story = { args: { initial: detail({ status: "CANCELLED", statusReason: "Found berries elsewhere", completedAt: minutesAgo(1) }, { paymentSummary: { paidCents: 4000, refundedCents: 0, outstandingCents: 0, toReturnCents: 0, status: "PAID" }, payments: [{ id: "story-payment", amountCents: 4000, method: "MOBILEPAY", kind: "PAYMENT", recordedAt: minutesAgo(30) }] }) } };
export const OnItsWay: Story = { args: { initial: detail({ ...delivery, status: "OUT_FOR_DELIVERY" }) } };
export const Loading: Story = { render: () => <OrderPageLoading /> };
export const EditLoading: Story = { render: () => <OrderEditLoading /> };
export const LoadFailed: Story = { render: () => <OrderLoadFailed page="Order" failure={{ message: "Could not load order.", missing: false }} onRetry={() => undefined} /> };
export const ViewOnly: Story = { args: { capabilities: none, initial: detail({ status: "CONFIRMED" }, { payments: undefined, paymentSummary: undefined }) } };
