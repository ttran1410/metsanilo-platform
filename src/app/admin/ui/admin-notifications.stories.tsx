import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import type { listNotifications } from "@/domain/notifications";
import { AdminNavigation } from "../navigation";
import { NotificationsList } from "../notifications/notifications-list";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

type Item = Awaited<ReturnType<typeof listNotifications>>["items"][number];
const item = (id: string, category: string, minutes: number, customerName: string, productNameEn: string, volumeMl: number, values: Partial<Item> = {}): Item => ({
  id, shopId: "story", orderId: id, category, title: "New order", body: "Order R-1", createdAt: new Date(Date.now() - minutes * 60_000).toISOString(), readAt: null, severity: "STANDARD", relatedOrderState: "AVAILABLE", deepLink: `/admin/orders/${id}`,
  order: { publicReference: `R-${id.toUpperCase()}`, customerName, status: "NEW", productNameEn, productNameFi: productNameEn, volumeMl }, ...values,
} as Item);
const read = { readAt: "2026-12-28T10:00:00.000Z" };
const waiting = [
  item("3191d7c10", "NEW_ORDER_OVERDUE", 22, "Aino Laine", "Blueberry", 5_000),
  item("8ff4eac13", "NEW_ORDER", 2, "Jari Salo", "Blueberry", 10_000),
  item("1b2939c12", "NEW_ORDER", 9, "Sari Niemi", "Raspberry", 5_000),
  item("a65d88c11", "NEW_ORDER", 16, "Mikko Koski", "Lingonberry", 5_000),
];
const all = [
  ...waiting,
  item("04c09bc14", "NEW_ORDER", 200, "Helena Ranta", "Blueberry", 5_000, { ...read, order: { ...waiting[0].order!, publicReference: "R-04C09BC14", customerName: "Helena Ranta", status: "CONFIRMED" } }),
  item("88c2f1a0b4", "READY_REVIEW", 1500, "Olli Virta", "Lingonberry", 5_000, { ...read, order: { ...waiting[0].order!, publicReference: "R-88C2F1A0B4", customerName: "Olli Virta", status: "PICKING" } }),
  item("gone", "NEW_ORDER", 9000, "", "", 0, { body: "Order R-77AB12C from Timo Lahti.", order: null, deepLink: null, relatedOrderState: "UNAVAILABLE" }),
];
const noOrders = waiting.map((one, index) => ({ ...one, body: `Order R-${index + 1} is waiting.`, order: null, deepLink: null, relatedOrderState: "UNKNOWN" as const }));

/** Answers the screen's requests, because Storybook has no server. */
function answer(unread: Item[], { every = all, fails = false, refuses = false } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/navigation-summary")) return Response.json({ data: { triageCount: 0, unreadCount: unread.length, ordersTodayCount: 31, pendingReviewCount: 4 } });
      if (!url.startsWith("/api/admin/notifications")) return original(input, init);
      if (fails || (refuses && init?.method)) return Response.json({ message: "No", correlationId: "story" }, { status: 500 });
      if (init?.method) return Response.json({ data: { count: unread.length } });
      const items = url.includes("state=ALL") ? every : unread;
      return Response.json({ data: { items, total: items.length, page: 1, pageSize: 25, unreadCount: unread.length, allCount: every.length, matchingUnreadCount: unread.length, categories: [] } });
    };
    return () => { window.fetch = original; };
  };
}

const modules = ["Dashboard", "Orders", "Availability", "Customers", "Products", "Seasons", "Reviews"].map((label) => ({ id: label.toLowerCase(), label, group: "Daily work", enabled: true }));
function Screen(props: ComponentProps<typeof NotificationsList>) {
  const items = [...modules.map((entry) => ({ ...entry, enabled: props.moduleAccess[entry.id] !== false })), { id: "notifications", label: "Notifications", enabled: true }, { id: "manual-orders", label: "New order", enabled: props.canConfirm }];
  return <><div className={`admin-app ${adminFont.variable}`}><AdminNavigation role="STAFF" displayName="Mika Salonen" items={items} title="Notifications" back={{ href: "/admin", label: "Back to the start" }} /><div className="ui-shell-content"><NotificationsList {...props} /></div></div><AdminToastRegion className={adminFont.variable} /></>;
}
const address = (query: Record<string, string>) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/notifications", query } } });
const meta = {
  title: "Admin / Notifications", component: Screen, parameters: { layout: "fullscreen", ...address({}) },
  args: { canConfirm: true, moduleAccess: { orders: true } }, beforeEach: answer(waiting),
} satisfies Meta<typeof Screen>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Unread: Story = {};
export const All: Story = { parameters: address({ state: "ALL" }) };
export const UpToDate: Story = { beforeEach: answer([]) };
export const NothingFound: Story = { beforeEach: answer([]), parameters: address({ q: "xyz" }) };
export const NotMarked: Story = { beforeEach: answer(noOrders, { refuses: true }), args: { canConfirm: false, moduleAccess: { orders: false } } };
export const LoadFailed: Story = { beforeEach: answer(waiting, { fails: true }) };
/** Orders open, but the person may not confirm them. */
export const ViewOnly: Story = { args: { canConfirm: false } };
export const WithoutOrders: Story = { beforeEach: answer(noOrders, { every: noOrders }), args: { canConfirm: false, moduleAccess: { orders: false } } };
