import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { subtractCalendarDays } from "@/lib/format";
import { OrderEditForm, type Order } from "../orders/[id]/edit/order-edit-view";
import { NewOrder } from "../orders/form/new-order-form";
import type { FormProduct } from "../orders/form/order-form-model";
import { PastOrder } from "../orders/form/past-order-form";
import { shopToday } from "../orders/list/orders-url-state";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const berry = (id: string, nameEn: string, color: FormProduct["product"]["color"], small: number, large: number): FormProduct => ({
  product: { id, nameEn, color, active: true },
  packages: [{ id: `${id}-5`, labelEn: "5 litres", volumeMl: 5000, priceCents: small, active: true }, { id: `${id}-10`, labelEn: "10 litres", volumeMl: 10_000, priceCents: large, active: true }],
});
const products = [berry("blueberry", "Blueberry", "blue", 4000, 7500), berry("lingonberry", "Lingonberry", "red", 3500, 6500), berry("raspberry", "Raspberry", "pink", 5500, 10_500), berry("cloudberry", "Cloudberry", "amber", 9000, 17_500)];
const today = shopToday();
const day = (ahead: number) => subtractCalendarDays(today, -ahead);
const LEFT: Record<string, number[]> = { blueberry: [105, 170, 190, 180, 200, 170, 200], lingonberry: [60, 90, 120, 110, 120, 115, 120], raspberry: [75, 95, 115, 0, 110, 100, 120], cloudberry: [90, 120, 120, 110, 120, 110, 5] };
const closed = { code: "DATE_CLOSED", message: "This day is closed" };

/** Storybook has no server. The litres follow the design; saving is answered by `onSave`. */
function fakeServer(onSave: () => Response) {
  const original = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(String(input), window.location.origin);
    if (!url.pathname.startsWith("/api/admin/")) return original(input, init);
    if (init?.method && init.method !== "GET") return onSave();
    const left = (productId: string, date: string) => { const ml = (LEFT[productId]?.[Array.from({ length: 7 }, (_, index) => day(index)).indexOf(date)] ?? 0) * 1000; return { remainingMl: ml, refusal: ml ? null : closed }; };
    if (url.pathname.endsWith("/external/days")) return Response.json({ data: products.flatMap(({ product }) => Array.from({ length: 7 }, (_, index) => { const date = subtractCalendarDays(url.searchParams.get("from")!, -index); return { productId: product.id, date, ...left(product.id, date) }; })) });
    if (url.pathname.endsWith("/external/check")) {
      const pack = products.flatMap(({ packages }) => packages).find(({ id }) => id === url.searchParams.get("packageId"))!;
      const { remainingMl, refusal } = left(url.searchParams.get("productId")!, url.searchParams.get("fulfillmentDate")!);
      const full = remainingMl < pack.volumeMl * Number(url.searchParams.get("quantity")) ? { code: "CAPACITY_CHANGED", message: "Not enough litres left" } : null;
      return Response.json({ data: { season: null, status: "ACTIVE", remainingMl, refusal: refusal ?? full, overrideRefusal: refusal ? null : full } });
    }
    const aino = { id: "story-customer", name: "Aino Laine", mobile: "+358401234567", version: 1, notes: "Prefers small crates.", metrics: { totalOrders: 6 } };
    if (url.pathname.endsWith("/customers")) return Response.json({ data: { items: [aino] } });
    if (url.pathname.includes("/customers/")) return Response.json({ data: { customer: aino, metrics: aino.metrics } });
    return Response.json({ data: [] });
  };
  return () => { window.fetch = original; };
}
const refused = (code: string, message: string) => () => Response.json({ code, message }, { status: 409 });
const Frame = ({ title, children }: { title?: string; children: ReactNode }) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title">{title ?? <AdminHeadingSlot />}</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}>{children}</div></div><AdminToastRegion className={adminFont.variable} /></>;

const permissions = { canSearchCustomers: true, canSaveProfile: true, canChangePrice: true, canOverrideClosedDay: true, canConfirm: true, canReadOrders: true };
const order: Order = {
  id: "story-order", publicReference: "R-1001", status: "CONFIRMED", version: 1, customerId: "story-customer", locale: "fi", productId: "blueberry", packageId: "blueberry-5", quantity: 1, volumeMl: 5000,
  fulfillmentDate: today, fulfillmentMethod: "PICKUP", orderSource: "PHONE", facebookProfile: null, customerName: "Aino Laine", mobile: "+358401234567", email: null, streetAddress: null, postalCode: null, city: null, itemSubtotalCents: 4000, deliveryFeeCents: 0,
};
const newOrder = (props: Partial<typeof permissions> & { webShopPause?: { id: string } } = {}) => <Frame title="New order"><NewOrder products={products} timezone="Europe/Helsinki" {...permissions} {...props} /></Frame>;
const edit = (change: Partial<Order> = {}, props = {}) => <Frame><OrderEditForm initial={{ ...order, ...change }} products={products} shopToday={today} moveScope={{ kind: "WINDOW", nameFi: "Talvi", startDate: day(-20), endDate: day(20) }} canChangeItemPrice canOverrideDeliveryFee canReadCustomers canSaveProfile onLoadLatest={async () => { throw new Error("Storybook has no server"); }} {...props} /></Frame>;
const past = (props = {}) => <Frame title="Record a past order"><PastOrder products={products} timezone="Europe/Helsinki" paymentMethods={["CASH", "MOBILEPAY", "CARD", "BANK_TRANSFER"]} canSearchCustomers canReadOrders canRecordPayment {...props} /></Frame>;

const meta = {
  title: "Admin / Order forms",
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/manual-orders" } } },
  beforeEach: () => fakeServer(refused("STALE_VERSION", "Order changed")),
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const NewOrderForm: Story = { render: () => newOrder() };
export const NewOrderWebShopPaused: Story = { render: () => newOrder({ webShopPause: { id: "story-pause" } }) };
export const NewOrderStaffOnly: Story = { render: () => newOrder({ canSearchCustomers: false, canSaveProfile: false, canChangePrice: false, canOverrideClosedDay: false, canConfirm: false, canReadOrders: false }) };
export const NewOrderLitresTaken: Story = { beforeEach: () => fakeServer(refused("CAPACITY_CHANGED", "Capacity changed")), render: () => newOrder() };
export const NewOrderConnectionLost: Story = { beforeEach: () => fakeServer(() => { throw new TypeError("Failed to fetch"); }), render: () => newOrder() };
export const NothingToSell: Story = { render: () => <Frame title="New order"><NewOrder products={[]} timezone="Europe/Helsinki" {...permissions} canReadProducts /></Frame> };
export const EditOrder: Story = { render: () => edit() };
export const EditSpecialPrice: Story = { render: () => edit({ packageId: "blueberry-10", quantity: 2, volumeMl: 20_000, itemSubtotalCents: 13_000 }) };
export const EditPaidDelivery: Story = { render: () => edit({ fulfillmentMethod: "DELIVERY", deliveryFeeCents: 800, streetAddress: "Testikatu 4", postalCode: "28100", city: "Pori" }, { hasRecordedPayment: true, canOverrideDeliveryFee: false }) };
export const EditEndedOrder: Story = { render: () => edit({ status: "PICKED_UP" }) };
export const PastOrderForm: Story = { render: () => past() };
export const PastOrderWithoutPayments: Story = { render: () => past({ canRecordPayment: false }) };
