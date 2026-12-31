import type { Meta, StoryObj } from "@storybook/react";
import { CustomerPage } from "../customers/[id]/customer-page";
import type { CustomerPermissions } from "../customers/customer-presentation";
import { CustomersWorkspace } from "../customers/customers-workspace";
import type { CustomerProfile, OrderItem } from "../customers/types/customer-profile";
import type { CustomerRow } from "../customers/types/customer-row";
import type { ProductLabel } from "../orders/list/order-presentation";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const products: ProductLabel[] = [{ id: "blue", nameFi: "Mustikka", nameEn: "Bilberry", color: "blue" }, { id: "straw", nameFi: "Mansikka", nameEn: "Strawberry", color: "red" }];
const levelRule = { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50_000, regularMinOrders: 3 };
const at = "2026-08-20T10:00:00.000Z";
type Level = "VIP" | "REGULAR" | null;
const person = (id: string, name: string, mobile: string | null, [orders, ml, cents]: [number, number, number], level: Level, values: Partial<CustomerRow> = {}): CustomerRow => ({
  id, name, mobile, email: null, marketingConsent: false, marketingConsentStatus: "UNKNOWN", notes: null, facebookProfile: null, version: 1, consentVersion: 1, updatedAt: at,
  metrics: { totalOrders: orders, completedOrders: orders, noShowCount: 0, lifetimeLitres: ml, totalSpendCents: cents, lastFulfillmentDate: orders ? "2026-08-20" : null, level, preferredMethod: "PICKUP", reviewCount: 0, averageRating: null, primaryAddress: null }, ...values,
});
const aino = person("aino", "Aino Korhonen", "+358 40 123 4567", [12, 86_000, 71_250], "VIP", { secondNames: ["Sari Korhonen"], email: "aino@example.com", streetAddress: "Metsätie 5", postalCode: "28100", city: "Pori", notes: "Wants the berries in two boxes. Calls before she comes.", preferredFulfillmentMethod: "PICKUP", preferredLanguage: "fi", marketingConsent: true, marketingConsentStatus: "CONSENTED", marketingConsentAt: at, marketingConsentSource: "ORDER_FORM" });
const matti = person("matti", "Matti Laine", "+358 40 555 0101", [3, 15_000, 14_400], "REGULAR", { duplicate: { pairedWith: ["matti-2"], reasons: ["PHONE"] }, preferredLanguage: "fi" });
const matti2 = person("matti-2", "M. Laine", "+358 40 555 0101", [1, 5_000, 4_800], null, { email: "m.laine@example.com", duplicate: { pairedWith: ["matti"], reasons: ["PHONE"] }, notes: "Red car", preferredLanguage: "en" });
const everybody = [aino, matti, matti2, person("sofia", "Sofia Alexandra Lindström-Mäkinen", "+358 50 222 3344", [4, 22_500, 19_900], "REGULAR"), person("new", "Kalle Niemi", null, [0, 0, 0], null, { email: "kalle@example.com" }), person("erased", "Anonymized customer", "ANONYMIZED-erased", [2, 8_000, 7_600], null)];

/** Storybook has no fixed day, so these end some days from now. */
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const endingSoon = [person("leena", "Leena Saari", "+358505550101", [1, 5_000, 3_500], null, { notes: "Frozen lingonberries.", dataEnd: { on: inDays(-13), because: "ORDER", from: inDays(-743) } }), person("olli", "Olli Niemi", "+358505550102", [0, 0, 0], null, { dataEnd: { on: inDays(12), because: "ADDED", from: inDays(-718) } }), person("pekka", "Pekka Salo", "+358505550107", [1, 5_000, 4_800], null, { retentionHoldUntil: inDays(81), retentionHoldReason: "Dispute about an order", dataEnd: { on: inDays(81), because: "HOLD", from: null } })];

const order = (id: string, day: string, berry: "blue" | "straw", ml: number, cents: number, status: OrderItem["status"] = "PICKED_UP"): OrderItem => ({ id, publicReference: `MN-${id}`, customerName: id === "1017" ? "Sari Korhonen" : "Aino Korhonen", productId: berry, productNameFi: berry === "blue" ? "Mustikka" : "Mansikka", productNameEn: berry === "blue" ? "Bilberry" : "Strawberry", packageLabelFi: "10 l", packageLabelEn: "10 l", status, fulfillmentDate: day, fulfillmentMethod: "PICKUP", volumeMl: ml, finalTotalCents: cents, itemSubtotalCents: cents, createdAt: `${day}T08:00:00.000Z` });
const summer = [order("1042", "2026-08-20", "blue", 10_000, 8_900), order("1017", "2026-08-02", "blue", 5_000, 4_800), order("0987", "2026-07-11", "straw", 5_000, 4_500, "CANCELLED")];
const before = [order("0611", "2025-08-14", "blue", 20_000, 17_000)];

function profileOf(customer: CustomerRow, values: Partial<CustomerProfile> = {}): CustomerProfile {
  const orders = customer.metrics!.totalOrders ? [...summer, ...before] : [];
  return {
    customer, anonymized: customer.id === "erased", levelRule, erasableReviewCount: customer.id === "aino" ? 1 : 0, orders, dataEnd: customer.dataEnd ? customer.dataEnd : customer.id === "erased" ? null : orders.length ? { on: "2028-08-20", because: "ORDER", from: "2026-08-20" } : { on: "2027-08-10", because: "ADDED", from: "2025-08-10" }, metrics: customer.metrics!,
    reviews: customer.id === "aino" ? [{ id: "review", rating: 5, originalText: "Fresh berries and a friendly pickup.", displayText: null, status: "APPROVED", featured: true, verifiedBuyer: true, orderId: "1042", sellerReplyText: "Thank you, Aino!", sellerRepliedAt: at, createdAt: at }] : [],
    timelineBySeason: orders.length ? [
      { sharedSeasonId: "2026", nameFi: "Kesä 2026", nameEn: "Summer 2026", startDate: "2026-06-15", endDate: "2026-09-30", archivedAt: null, orderCount: 3, fulfilledMl: 15_000, orders: summer },
      { sharedSeasonId: "2025", nameFi: "Kesä 2025", nameEn: "Summer 2025", startDate: "2025-06-15", endDate: "2025-09-30", archivedAt: at, orderCount: 1, fulfilledMl: 20_000, orders: before },
    ] : [],
    audit: [{ id: "a2", action: "customer.updated", actor: "maija@example.com", actorName: "Maija Mäkinen", detailsJson: JSON.stringify({ changedFields: ["notes", "contact"] }), createdAt: at }, { id: "a1", action: "customer.created", actor: "public", actorName: null, detailsJson: JSON.stringify({ source: "ORDER_FORM" }), createdAt: "2025-08-10T10:00:00.000Z" }],
    identityConflicts: customer.duplicate ? customer.duplicate.pairedWith.map((id) => ({ id, name: everybody.find((other) => other.id === id)!.name, reasons: customer.duplicate!.reasons })) : [], ...values,
  };
}

/** Answers the screens' requests, because Storybook has no server. */
function answer({ rows = everybody, change = {}, fails = false, waits = false }: { rows?: CustomerRow[]; change?: Partial<CustomerProfile>; fails?: boolean; waits?: boolean } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      const [, id] = /^\/api\/admin\/customers\/?([^/]*)/.exec(url.pathname) ?? [];
      if (id === undefined) return original(input, init);
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed", correlationId: "story" }, { status: 500 });
      if (init?.method) return Response.json({ code: "STALE_VERSION", message: "Changed" }, { status: 409 });
      const found = [...everybody, ...rows].find((customer) => customer.id === id);
      if (id) return found ? Response.json({ data: profileOf(found, change) }) : Response.json({ code: "NOT_FOUND", message: "Customer not found" }, { status: 404 });
      const view = url.searchParams.get("view");
      const items = view === "duplicates" ? rows.filter(({ duplicate }) => duplicate) : view === "vip" ? rows.filter(({ metrics }) => metrics?.level === "VIP") : rows;
      return Response.json({ data: { items, total: items.length, levelRule, summary: { totalCustomers: rows.length, vipCount: 1, regularCount: 2, duplicateCount: rows.filter(({ duplicate }) => duplicate).length, endingCount: rows.filter(({ dataEnd }) => dataEnd).length, consentCount: 1 } } });
    };
    return () => { window.fetch = original; };
  };
}

const everything: CustomerPermissions = { canEdit: true, canWriteConsent: true, canResolveIdentity: true, canErase: true, canRetain: true, canCreateOrder: true, canReadOrders: true, canReadReviews: true, canAskForReview: true };
const viewOnly: CustomerPermissions = { ...everything, canEdit: false, canWriteConsent: false, canResolveIdentity: false, canErase: false, canRetain: false, canCreateOrder: false };
// Storybook does not follow changes of the address, so what is open comes from the story.
const address = (query: Record<string, string> = { open: "" }) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/customers", query } } });

const meta = {
  title: "Admin / Customers", component: CustomersWorkspace,
  parameters: { layout: "fullscreen", ...address({ open: "aino" }) },
  args: { products, permissions: everything },
  beforeEach: answer(),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title"><AdminHeadingSlot /></h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof CustomersWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
function page(id: string): Story["render"] {
  return function Page({ products: berries, permissions }) { return <CustomerPage customerId={id} products={berries} permissions={permissions} />; };
}

export const List: Story = {};
export const ListOnly: Story = { parameters: address() };
/** Compare opens the two profiles, and joining is refused as changed by somebody else. */
export const PossibleDuplicates: Story = { parameters: address({ view: "duplicates", open: "matti" }) };
export const DuplicatesList: Story = { parameters: address({ view: "duplicates", open: "" }) };
/** Keep is refused as changed by somebody else. */
export const DataEndsSoon: Story = { beforeEach: answer({ rows: endingSoon }), parameters: address({ view: "ending", open: "leena" }) };
export const DataEndsSoonOnHold: Story = { beforeEach: answer({ rows: endingSoon }), parameters: address({ view: "ending", open: "pekka" }) };
export const ViewOnly: Story = { args: { permissions: viewOnly } };
export const Empty: Story = { beforeEach: answer({ rows: [] }), parameters: address() };
export const Loading: Story = { beforeEach: answer({ waits: true }), parameters: address() };
export const DidNotLoad: Story = { beforeEach: answer({ fails: true }), parameters: address() };
export const Profile: Story = { render: page("aino") };
export const ProfileLoading: Story = { render: page("aino"), beforeEach: answer({ waits: true }) };
export const ProfileMayBeDuplicate: Story = { render: page("matti") };
/** An open order and a hold stand in the way of erasing. */
export const ProfileCannotBeErased: Story = { render: page("aino"), beforeEach: answer({ change: { dataEnd: null, customer: { ...aino, retentionHoldUntil: "2099-01-31T23:59:59.000Z", retentionHoldReason: "Dispute about an order" }, orders: [order("1050", "2026-08-28", "blue", 10_000, 8_900, "CONFIRMED"), ...summer] } }) };
export const ProfileErased: Story = { render: page("erased") };
export const ProfileViewOnly: Story = { render: page("aino"), args: { permissions: viewOnly } };
export const ProfileGone: Story = { render: page("nobody") };
