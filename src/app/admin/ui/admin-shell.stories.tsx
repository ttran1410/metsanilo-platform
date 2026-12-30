import type { Meta, StoryObj } from "@storybook/react";
import { AdminNavigation } from "../navigation";
import { adminFont } from "./admin-font";

type NavigationItem = Parameters<typeof AdminNavigation>[0]["items"][number];
const items: NavigationItem[] = [
  { id: "dashboard", label: "Dashboard", group: "Daily work", enabled: true },
  { id: "notifications", label: "Notifications", enabled: true },
  { id: "orders", label: "Orders", group: "Daily work", enabled: true, shortcuts: [
    { id: "to-confirm", label: "To confirm", href: "/admin/orders?view=NEEDS_CONFIRMATION" },
    { id: "packing", label: "Packing", href: "/admin/orders?mode=KANBAN" },
    { id: "pickup", label: "Pickup desk", href: "/admin/orders?mode=TERMINAL" },
    { id: "unpaid", label: "Unpaid", href: "/admin/orders?view=UNPAID" },
  ] },
  { id: "availability", label: "Availability", group: "Daily work", enabled: true, shortcuts: [{ id: "plan-capacity", label: "Plan capacity", href: "/admin/availability?plan=1" }] },
  { id: "manual-orders", label: "New order", enabled: true },
  { id: "customers", label: "Customers", group: "Daily work", enabled: true, shortcuts: [{ id: "duplicates", label: "Possible duplicates", href: "/admin/customers?view=duplicates" }] },
  { id: "products", label: "Products", group: "Catalog", enabled: true },
  { id: "seasons", label: "Seasons", group: "Catalog", enabled: true },
  { id: "reviews", label: "Reviews", group: "Catalog", enabled: true },
  { id: "storefront", label: "Storefront", group: "Catalog", href: "/admin/media", enabled: true, shortcuts: [{ id: "photos", label: "Photos", href: "/admin/media" }, { id: "theme", label: "Theme", href: "/admin/theme" }] },
  { id: "reports", label: "Reports", group: "Manage", enabled: true },
  { id: "users", label: "Users", group: "Manage", enabled: true },
  { id: "audit", label: "Audit log", group: "Manage", enabled: true },
  { id: "settings", label: "Settings", group: "Manage", enabled: true },
];

const found = {
  customers: [{ id: "aino", name: "Aino Laine", mobile: "+358 40 999 2010", matchStatus: "MATCHED", metrics: { totalOrders: 6 } }],
  orders: [["1", "NEW", "PICKUP", 5_000, "UNPAID", 4_000], ["2", "PICKING", "DELIVERY", 10_000, "PAID", 0]].map(([id, status, fulfillmentMethod, volumeMl, paymentStatus, outstandingCents]) => ({ id, status, fulfillmentMethod, volumeMl, paymentStatus, outstandingCents, customerName: "Aino Laine", productNameEn: "Blueberry", productColor: "blue", finalTotalCents: 4_000, fulfillmentDate: "2026-12-31" })),
  products: [{ product: { id: "blueberry", nameEn: "Blueberry", color: "blue", active: true, showOnReserve: true }, packages: [{ volumeMl: 5_000, priceCents: 4_000, active: true }], sales: { hiddenOffSeason: false, state: "IN_SEASON", windows: [] }, gaps: [], selling: true }],
  reviews: [{ id: "r", displayName: "Aino Laine", rating: 5, originalText: "Really fresh berries, easy pickup." }],
};
/** Type in the search box: "aino" finds something in every list, "none" finds nothing, and "error" lets the orders fail. */
function answerSearch() {
  const original = window.fetch;
  window.fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(String(input), window.location.origin);
    if (pathname.endsWith("/navigation-summary")) return Response.json({ data: { triageCount: 3, unreadCount: 4, ordersTodayCount: 31, pendingReviewCount: 4 } });
    const list = Object.entries(found).find(([name]) => pathname === `/api/admin/${name}`);
    if (!list) return original(input, init);
    const q = searchParams.get("q");
    if (q === "error" && list[0] === "orders") return Response.json({ message: "No" }, { status: 500 });
    const items = q === "none" ? [] : list[1];
    return Response.json({ data: { items, total: list[0] === "orders" ? items.length * 6 : items.length } });
  };
  return () => { window.fetch = original; };
}

function ShellStory({ limited = false }: { limited?: boolean }) {
  const visibleItems = limited ? items.filter((item) => !["users", "audit", "settings"].includes(item.id)) : items;
  return <div className={`admin-app ${adminFont.variable}`}><AdminNavigation role={limited ? "STAFF" : "ADMIN"} displayName={limited ? "Mika Salonen" : "Shop Admin"} items={visibleItems} /><main className="ui-shell-content p-6"><h1>The page</h1></main></div>;
}

const meta = { title: "Admin / Shell", component: ShellStory, beforeEach: answerSearch, parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/reviews" } } }, argTypes: { limited: { control: "boolean" } } } satisfies Meta<typeof ShellStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const FullNavigation: Story = { args: { limited: false } };
export const LimitedNavigation: Story = { args: { limited: true } };
