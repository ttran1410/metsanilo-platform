import type { Meta, StoryObj } from "@storybook/react";
import { AdminNavigation } from "../navigation";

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
  { id: "customers", label: "Customers", group: "Daily work", enabled: true, shortcuts: [{ id: "duplicates", label: "Possible duplicates", href: "/admin/customers?view=duplicates" }, { id: "data-ends", label: "Data ends soon", href: "/admin/customers?view=ending" }] },
  { id: "products", label: "Products", group: "Catalog", enabled: true },
  { id: "seasons", label: "Seasons", group: "Catalog", enabled: true },
  { id: "reviews", label: "Reviews", group: "Catalog", enabled: true },
  { id: "storefront", label: "Storefront", group: "Catalog", href: "/admin/media", enabled: true, shortcuts: [{ id: "photos", label: "Photos", href: "/admin/media" }, { id: "theme", label: "Look and theme", href: "/admin/theme" }] },
  { id: "reports", label: "Reports", group: "Manage", enabled: true },
  { id: "users", label: "Users", group: "Manage", enabled: true },
  { id: "audit", label: "Audit log", group: "Manage", enabled: true },
  { id: "settings", label: "Settings", group: "Manage", enabled: true },
];

function ShellStory({ limited = false }: { limited?: boolean }) {
  const visibleItems = limited ? items.filter((item) => !["users", "audit", "settings"].includes(item.id)) : items;
  return <div className="admin-app"><AdminNavigation role={limited ? "STAFF" : "ADMIN"} displayName={limited ? "Mika Salonen" : "Shop Admin"} items={visibleItems} /><main className="ui-shell-content p-6"><h1>The page</h1></main></div>;
}

const meta = { title: "Admin / Shell", component: ShellStory, parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/orders" } } }, argTypes: { limited: { control: "boolean" } } } satisfies Meta<typeof ShellStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const FullNavigation: Story = { args: { limited: false } };
export const LimitedNavigation: Story = { args: { limited: true } };
