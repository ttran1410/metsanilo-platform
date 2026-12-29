import type { Meta, StoryObj } from "@storybook/react";
import type { AuditDiff, FormattedAuditItem } from "@/domain/audit";
import { AuditLog } from "../audit/audit-log";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const entry = (id: string, minutes: number, who: string, action: string, actionTitle: string, entityType: string, label: string, href: string | undefined, diff: Partial<AuditDiff>): FormattedAuditItem => ({
  id, actor: who, actorInfo: { name: who, type: who === "System" ? "SYSTEM" : "STAFF", ...(who !== "System" && { subtitle: `${who.split(" ")[0].toLowerCase()}@example.com` }) }, action, actionTitle, actionIcon: "Activity", entityType, entityId: id,
  targetInfo: { label, href }, detailsJson: "{}", createdAt: ago(minutes), severity: "STANDARD", category: "ORDERS", diff: { summary: "", ...diff },
});
const change = (field: string, oldVal: unknown, newVal: unknown) => ({ field, oldVal, newVal });
const events = [
  entry("price", 1, "Maria Example", "order.pricing_updated", "Changed the price", "order", "R-D7EF5FC18", "/admin/orders/1", { changes: [change("itemSubtotalCents", 4000, 3500)], reason: "Own crate", rawPayload: { fromItemSubtotalCents: 4000, toItemSubtotalCents: 3500, reason: "Own crate" } }),
  entry("confirm", 8, "Pekka Example", "order.status_changed", "Confirmed the order", "order", "R-EE57FDC16", "/admin/orders/2", { changes: [change("value", "NEW", "CONFIRMED")] }),
  entry("capacity", 30, "Shop Admin", "capacity.updated", "Changed capacity", "availability", "Blueberry, 28 Dec", "/admin/availability", { changes: [change("ml", 180_000, 200_000)] }),
  entry("paid", 44, "Pekka Example", "order.payment_recorded", "Took a payment", "order", "R-04C09BC14", "/admin/orders/3", { rawPayload: { amountCents: 4800, method: "MOBILEPAY" } }),
  entry("season", 1500, "Maria Example", "season.updated", "Edited the season", "season", "Winter 2026", "/admin/seasons", { changes: [change("nameEn", "Winter", "Winter 2026"), change("endDate", "2027-01-15", "2027-01-31"), change("nameFi", "Talvi", "Talvi 2026")] }),
  entry("text", 1560, "Maria Example", "product.updated", "Edited the product", "product", "Cloudberry", "/admin/products/1", { changedFields: ["descriptionFi"], rawPayload: { changedFields: ["descriptionFi"] } }),
  entry("hidden", 1600, "Shop Admin", "customer.updated", "Edited the customer", "customer", "Customer 1f03ab2c", undefined, { summary: "Details are hidden. They need the permission “See customers”.", hidden: true }),
];

/** Answers the screen's requests, because Storybook has no server. */
function answerWith(items: FormattedAuditItem[], fails = false) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (!url.startsWith("/api/admin/audit")) return original(input, init);
      if (fails) return Response.json({ message: "No", correlationId: "story" }, { status: 500 });
      return Response.json({ data: { items, total: items.length, page: 1, limit: 25, totalPages: 1, actors: ["Maria Example", "Pekka Example", "Shop Admin", "System"].map((label) => ({ value: label, label })) } });
    };
    return () => { window.fetch = original; };
  };
}

const meta = {
  title: "Admin / Audit log", component: AuditLog, // Storybook does not follow changes of the address, so the event is open from the start.
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin/audit", query: { open: "price" } } } },
  args: { canExport: true, moduleAccess: { orders: true, customers: true, products: true, availability: true, seasons: true } },
  beforeEach: answerWith(events),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-header-row"><div id="ui-header-actions" className="ui-header-actions" /></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof AuditLog>;
export default meta;
type Story = StoryObj<typeof meta>;
const address = (query: Record<string, string>) => ({ nextjs: { navigation: { query } } });
export const OneEvent: Story = {};
export const List: Story = { parameters: address({ open: "" }) };
export const SeveralChanges: Story = { parameters: address({ open: "season" }) };
export const ValuesNotKept: Story = { parameters: address({ open: "text" }) };
export const HiddenDetails: Story = { parameters: address({ open: "hidden" }) };
export const MissingEvent: Story = { parameters: address({ open: "gone" }) };
export const NothingFound: Story = { beforeEach: answerWith([]), parameters: address({ open: "", actor: "Maria Example" }) };
export const NoEvents: Story = { beforeEach: answerWith([]), parameters: address({ open: "" }) };
export const LoadFailed: Story = { beforeEach: answerWith([], true), parameters: address({ open: "" }) };
export const WithoutExportOrLinks: Story = { args: { canExport: false, moduleAccess: { orders: false } } };
