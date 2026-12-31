import type { Meta, StoryObj } from "@storybook/react";
import { getStartOfWeek } from "@/domain/availability-calendar";
import { subtractCalendarDays } from "@/lib/format";
import { Availability } from "../availability/availability-page";
import type { AvailabilityData } from "../availability/day-model";
import type { PlanRequest } from "../availability/requests";
import { shopToday } from "../shared/shop-location";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const today = shopToday();
const day = (offset: number) => subtractCalendarDays(today, -offset);
const berries = [
  { id: "blueberry", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" as const, litres: 200, reserved: [95, 30, 10, 20, 0, 30, 0] },
  { id: "lingonberry", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" as const, litres: 120, reserved: [60, 30, 0, 10, 0, 5, 0] },
  { id: "raspberry", nameFi: "Vadelma", nameEn: "Raspberry", color: "pink" as const, litres: 120, reserved: [45, 25, 5, 0, 10, 20, 0] },
  { id: "cloudberry", nameFi: "Lakka", nameEn: "Cloudberry", color: "amber" as const, litres: 120, reserved: [30, 0, 0, 10, 0, 10, 0] },
];
type HarvestStory = { berry: string; status: "COMPLETED" | "PAUSED" | "UPCOMING" };
const data = (closed: string, startsLater = "", harvest?: HarvestStory) => (start: string) => ({
  startDate: start, endDate: subtractCalendarDays(start, -6), today, sharedSeasonsEnforced: harvest !== undefined,
  products: berries.map(({ id, nameFi, nameEn }) => ({ id, nameFi, nameEn, active: true, availableFrom: id === startsLater ? day(12) : "2000-01-01", availableThrough: "2099-12-31", seasons: harvest ? [{ id: `${id}-harvest`, productId: id, startDate: day(-6), endDate: day(9), archivedAt: null, status: id === harvest.berry ? harvest.status : "ACTIVE", effectiveStatus: id === harvest.berry ? harvest.status : "ACTIVE", pause: id === harvest.berry && harvest.status === "PAUSED" ? "ASSIGNMENT_NOT_ACTIVE" : null }] : [] })),
  // Six days before today and nine after it; later days have no plan yet.
  rows: berries.filter(({ id }) => id !== startsLater).flatMap(({ id, litres, reserved }) => Array.from({ length: 16 }, (_, index) => {
    const businessDate = day(index - 6);
    const manualSoldOut = closed === `${id}/${index - 6}`;
    return { mask: null, sells: id !== harvest?.berry, availability: { id: `${id}-${businessDate}`, productId: id, businessDate, seasonId: harvest ? `${id}-harvest` : null, capacityMl: litres * 1000, reservedMl: (reserved[index - 6] ?? 0) * 1000, acceptsOrders: !manualSoldOut, manualSoldOut, manualSoldOutReason: manualSoldOut ? "Unsafe weather" : null, cutoffOverride: null, version: 1 } };
  })),
}) as unknown as AvailabilityData;

function preview({ productId, dates, capacityMl }: PlanRequest) {
  const { rows } = data("")(dates[0]);
  return { productId, assignments: [], entries: dates.map((date) => {
    const row = rows.find(({ availability }) => availability.productId === productId && availability.businessDate === date)?.availability;
    return { date, availabilityId: row?.id ?? null, version: row?.version ?? null, currentCapacityMl: row?.capacityMl ?? null, reservedMl: row?.reservedMl ?? 0, legacyReservation: null, nextCapacityMl: capacityMl, block: null, canApply: capacityMl >= (row?.reservedMl ?? 0) };
  }) };
}

/** Answers the page's requests, because Storybook has no server. Every save is refused as a change by somebody else. */
function answer({ closed = "raspberry/3", startsLater = "", harvest = undefined as HarvestStory | undefined, fails = false, waits = false } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (!url.pathname.startsWith("/api/admin/")) return original(input, init);
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      if (url.pathname.endsWith("/plan")) return Response.json({ data: preview(JSON.parse(String(init!.body))) });
      if (init?.method) return Response.json({ code: "STALE_VERSION", message: "Availability changed" }, { status: 409 });
      return Response.json({ data: data(closed, startsLater, harvest)(url.searchParams.get("startDate") ?? getStartOfWeek(today)) });
    };
    return () => { window.fetch = original; };
  };
}
const address = (query: Record<string, string>) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/availability", query } } });
const meta = {
  title: "Admin / Availability", component: Availability,
  parameters: { layout: "fullscreen", ...address({}) },
  args: { products: berries, today, permissions: { canManage: true, canClose: true, canOverrideCutoff: true, canReadOrders: true, canReadProducts: true, canReadWaitingList: false } },
  beforeEach: answer(),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title"><AdminHeadingSlot /></h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof Availability>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Week: Story = {};
export const NextWeek: Story = { parameters: address({ startDate: day(7) }) };
export const LastWeek: Story = { parameters: address({ startDate: day(-7) }) };
export const ClosedDay: Story = { parameters: address({ productId: "raspberry", startDate: day(3) }) };
export const Reopen: Story = { parameters: address({ productId: "raspberry", startDate: day(3), reopen: "1" }) };
/** The day is before the berry's first day of sales. */
export const BeforeSales: Story = { parameters: address({ productId: "raspberry" }), beforeEach: answer({ closed: "", startsLater: "raspberry" }) };
/** The day has litres, but its harvest is completed, so nothing on it can be changed. */
export const CompletedHarvest: Story = { parameters: address({ productId: "raspberry" }), beforeEach: answer({ harvest: { berry: "raspberry", status: "COMPLETED" } }) };
/** Customers cannot order the berry now, but its litres stay planned and can be changed. */
export const PausedHarvest: Story = { parameters: address({ productId: "raspberry" }), beforeEach: answer({ harvest: { berry: "raspberry", status: "PAUSED" } }) };
export const HarvestNotStarted: Story = { parameters: address({ productId: "raspberry" }), beforeEach: answer({ harvest: { berry: "raspberry", status: "UPCOMING" } }) };
export const Plan: Story = { parameters: address({ plan: "1" }) };
/** Staff may close a day, and no more. */
export const CloseOnly: Story = { args: { permissions: { canManage: false, canClose: true, canOverrideCutoff: false, canReadOrders: true, canReadProducts: true, canReadWaitingList: false } } };
export const ViewOnly: Story = { args: { permissions: { canManage: false, canClose: false, canOverrideCutoff: false, canReadOrders: false, canReadProducts: false, canReadWaitingList: false } } };
export const NoBerries: Story = { args: { products: [] } };
export const Loading: Story = { beforeEach: answer({ waits: true }) };
export const DidNotLoad: Story = { beforeEach: answer({ fails: true }) };
