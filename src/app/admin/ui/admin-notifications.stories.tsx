import type { Meta, StoryObj } from "@storybook/react";
import type { NotificationItem } from "../notifications/notification-text";
import { NotificationsWorkspace } from "../notifications/notifications-workspace";
import { SearchEverything } from "../search-everything";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";

const order = (publicReference: string, customerName: string, productNameEn = "Blueberry", status: NonNullable<NotificationItem["order"]>["status"] = "NEW") => ({ publicReference, customerName, status, productNameEn, productNameFi: productNameEn, volumeMl: 5000 });
const about = (id: string, category: string, minutesAgo: number, what: NotificationItem["order"], readAt: string | null = null): NotificationItem => ({ id, category, title: category, body: "", relatedOrderState: "AVAILABLE", order: what, deepLink: `/admin/orders/${id}`, readAt, createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() });
const waiting = [
  about("a", "NEW_ORDER_OVERDUE", 20, order("R-3191D7C10", "Aino Laine")),
  about("b", "NEW_ORDER", 12, order("R-8FF4EAC13", "Jari Salo")),
  about("c", "NEW_ORDER", 17, order("R-1B2939C12", "Sari Niemi", "Raspberry")),
];
const read = [about("d", "NEW_ORDER", 180, order("R-04C09BC14", "Helena Ranta", "Blueberry", "CONFIRMED"), "2026-12-28T10:00:00.000Z"), about("e", "READY_REVIEW", 1500, order("R-88C2F1A0B4", "Olli Virta", "Lingonberry", "READY"), "2026-12-28T10:00:00.000Z")];

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(unread: NotificationItem[]) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/notifications")) {
        const items = url.includes("state=ALL") ? [...unread, ...read] : unread;
        return Response.json({ data: init?.method ? { count: unread.length } : { items, page: 1, pageSize: 25, total: items.length, unreadCount: unread.length, matchingUnreadCount: unread.length, allCount: unread.length + read.length, categories: ["NEW_ORDER", "NEW_ORDER_OVERDUE", "READY_REVIEW"] } });
      }
      const page = (items: unknown[]) => Response.json({ data: { items, total: items.length } });
      if (url.startsWith("/api/admin/customers")) return page([{ id: "c1", name: "Aino Laine", mobile: "+358 40 999 2010", email: null, metrics: { totalOrders: 6 } }]);
      if (url.startsWith("/api/admin/orders")) return page([{ id: "a", publicReference: "R-3191D7C10", customerName: "Aino Laine", productId: "p1", productNameEn: "Blueberry", volumeMl: 5000, fulfillmentMethod: "PICKUP", status: "NEW", amountDueCents: 4000, itemSubtotalCents: 4000 }]);
      if (url.startsWith("/api/admin/reviews")) return page([{ id: "r1", displayName: "Aino Laine", rating: 5, originalText: "Really fresh berries, easy pickup.", displayText: null }]);
      if (url.startsWith("/api/admin/products")) return page([{ product: { id: "p1", nameEn: "Blueberry", nameFi: "Mustikka", active: true, color: "blue" } }]);
      return original(input, init);
    };
    return () => { window.fetch = original; };
  };
}

const at = (query: Record<string, string> = {}) => ({ nextjs: { navigation: { query } } });
const meta = {
  title: "Admin / Notifications and search", component: NotificationsWorkspace,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/notifications" } } },
  args: { canReadOrders: true, canReadAvailability: true, canReadReviews: true, canConfirm: true },
  beforeEach: answerWith(waiting),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title">Notifications</h1><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof NotificationsWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Unread: Story = {};
export const All: Story = { parameters: at({ state: "all" }) };
export const UpToDate: Story = { beforeEach: answerWith([]) };
export const ViewOnly: Story = { args: { canConfirm: false } };
/** Type a name to see the groups. */
export const Search: Story = { render: () => <SearchEverything items={["customers", "orders", "reviews", "products"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), enabled: true }))} onClose={() => undefined} /> };
