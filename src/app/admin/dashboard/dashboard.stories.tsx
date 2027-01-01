import type { Meta, StoryObj } from "@storybook/react";
import type { Dashboard } from "@/domain/dashboard";
import { subtractCalendarDays } from "@/lib/format";
import { shopToday } from "../shared/shop-location";
import { adminFont } from "../ui/admin-font";
import { AdminHeadingSlot } from "../ui/admin-header-actions";
import { AdminToastRegion } from "../ui/admin-messages";
import { AdminDashboard } from "./dashboard-workspace";
import type { DashboardCapabilities } from "./dashboard-capabilities";
import type { NeedsActionItem } from "./needs-you-now";
import "../ui/admin-menu.css";

const today = shopToday();
const item = (number: number, customerName: string, berry: "blueberry" | "lingonberry" | "raspberry", volumeMl: number, more: Partial<NeedsActionItem> & Pick<NeedsActionItem, "reason">): NeedsActionItem => ({
  orderId: `story-${number}`, publicReference: `R-10000${number}`, customerName, productId: berry, productNameEn: `${berry[0].toUpperCase()}${berry.slice(1)}`, volumeMl, version: 1, status: "NEW", fulfillmentDate: today, ...more,
});
const items = [
  item(1, "Aino Laine", "blueberry", 5000, { reason: "NEW", waitingMinutes: 42 }),
  item(2, "Mikko Koski", "lingonberry", 5000, { reason: "NEW", waitingMinutes: 18 }),
  item(3, "Sari Niemi", "raspberry", 5000, { reason: "NEW", waitingMinutes: 9 }),
  item(4, "Jari Salo", "blueberry", 10000, { reason: "NEW", waitingMinutes: 4 }),
  item(5, "Anna Berg", "lingonberry", 10000, { reason: "FEE_MISSING", status: "CONFIRMED" }),
  item(6, "Jari Salo", "blueberry", 5000, { reason: "READY_UNPAID", status: "READY", outstandingCents: 4800 }),
  item(7, "Olli Virta", "blueberry", 5000, { reason: "READY_UNPAID", status: "READY", outstandingCents: 4000 }),
];
const stock = [["blueberry", "Blueberry", 105000, 200000], ["cloudberry", "Cloudberry", 90000, 120000], ["lingonberry", "Lingonberry", 60000, 120000], ["raspberry", "Raspberry", 75000, 120000]] as const;
const data: Dashboard = {
  businessDate: today,
  asOf: new Date().toISOString(),
  needsAction: { total: items.length, items },
  funnel: { intake: { count: 4, volumeMl: 25000 }, confirm: { count: 9, volumeMl: 60000 }, packing: { count: 6, volumeMl: 45000 }, ready: { count: 7, volumeMl: 50000 }, done: { count: 5, volumeMl: 50000 } },
  financials: { outstandingCents: 111000, collectedCents: 99400, grossBookedCents: 210400, pendingFeeCount: 2 },
  volume: { configuredMl: 560000, reservedMl: 230000, remainingMl: 330000, byProduct: stock.map(([productId, productName, remainingMl, configuredMl]) => ({ productId, productName, remainingMl, configuredMl })) },
  lookahead: [230, 85, 15, 40, 10, 65, 0].map((litres, day) => ({ date: subtractCalendarDays(today, -day), configuredMl: 560000, reservedMl: litres * 1000, remainingMl: 560000 - litres * 1000 })),
};
const all: DashboardCapabilities = { canReadOrders: true, canReadAvailability: true, canPlanCapacity: true, canReadPaymentsReport: true, canTransitionOrders: true, canUpdateOrders: true, canRecordPayment: true, canReadWaitingList: true, canWriteWaitingList: true, canReplyInInbox: true };

const meta = {
  title: "Admin / Dashboard", component: AdminDashboard,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/admin" } } },
  args: { initialData: data, capabilities: all, products: [{ id: "blueberry", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" }, { id: "lingonberry", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" }, { id: "raspberry", nameFi: "Vadelma", nameEn: "Raspberry", color: "pink" }, { id: "cloudberry", nameFi: "Lakka", nameEn: "Cloudberry", color: "amber" }] },
  // Storybook has no server: every request fails, so a refresh keeps the numbers and says that they may be old.
  beforeEach: () => {
    const original = window.fetch;
    window.fetch = async (input, init) => String(input).startsWith("/api/admin/") ? Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) : original(input, init);
    return () => { window.fetch = original; };
  },
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><h1 className="ui-header-title"><AdminHeadingSlot /></h1></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof AdminDashboard>;
export default meta;
type Story = StoryObj<typeof meta>;
export const HarvestDay: Story = {};
export const EveryReason: Story = { args: { initialData: { ...data, needsAction: { total: 63, items: [
  item(8, "Eero Mäki", "raspberry", 5000, { reason: "OVERDUE", status: "CONFIRMED", fulfillmentDate: subtractCalendarDays(today, 2) }),
  item(9, "Helmi Aalto", "blueberry", 5000, { reason: "IDENTITY_REVIEW" }),
  ...items.slice(0, 5),
  item(10, "Liisa Rantanen-Korhonen", "blueberry", 12500, { reason: "ADDRESS_MISSING", status: "CONFIRMED" }),
  ...items.slice(5),
  item(11, "Pekka Oja", "lingonberry", 5000, { reason: "READY_UNPAID", status: "PICKED_UP", outstandingCents: 104850 }),
  item(12, "Tiina Lehto", "blueberry", 5000, { reason: "EXCEPTION", status: "CANCELLED_BY_CUSTOMER" }),
] } } } };
/** Somebody waits, an answer was not seen, and nobody watches the chat (#1203). */
export const InboxWaits: Story = { args: { initialData: { ...data, needsAction: { total: 2, items: items.slice(0, 2) }, inbox: { total: 2, items: [{ id: "story-chat-1", name: "Mikko Koski", answerNotSeen: false, late: false }, { id: "story-chat-2", name: null, answerNotSeen: true, late: false }], nobodyWatches: true } } } };
export const QuietDay: Story = { args: { initialData: { ...data, needsAction: { total: 0, items: [] }, volume: { configuredMl: 0, reservedMl: 0, remainingMl: 0, byProduct: [] } } } };
const nobody = { count: 0, volumeMl: 0 };
export const FinishedDay: Story = { args: { initialData: { ...data, needsAction: { total: 0, items: [] }, funnel: { intake: nobody, confirm: nobody, packing: nobody, ready: nobody, done: { count: 31, volumeMl: 230000 } }, financials: { outstandingCents: 0, collectedCents: 222000, grossBookedCents: 222000, pendingFeeCount: 0 } } } };
export const OnePartFailed: Story = { args: { initialData: { ...data, volume: null, lookahead: null } } };
export const ViewOnly: Story = { args: { initialData: { ...data, financials: undefined, needsAction: { total: 5, items: items.slice(0, 5) } }, capabilities: { ...all, canReadPaymentsReport: false, canTransitionOrders: false, canUpdateOrders: false, canRecordPayment: false } } };
export const Loading: Story = { args: { initialData: undefined }, beforeEach: () => { const original = window.fetch; window.fetch = () => new Promise(() => {}); return () => { window.fetch = original; }; } };
export const DidNotLoad: Story = { args: { initialData: undefined } };
