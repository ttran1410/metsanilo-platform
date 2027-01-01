import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import type { SaleGap } from "@/domain/harvest-sale-state";
import type { ProductColor } from "../products/product-presentation";
import { ProductHarvests } from "../products/seasons/product-harvests";
import type { ProductHarvest } from "../products/seasons/season-query";
import { ReconciliationView } from "../seasons/reconciliation/reconciliation-view";
import type { SeasonAssignment, SeasonDetail, SeasonListItem, SeasonStatus, SharedSeason } from "../seasons/season-model";
import type { SeasonAccess } from "../seasons/season-panel";
import { SeasonsWorkspace } from "../seasons/seasons-workspace";
import { adminFont } from "./admin-font";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";
import "../products/products.css";

const TODAY = "2026-12-28";
const season = (id: string, nameEn: string, nameFi: string, startDate: string, endDate: string, status: SeasonStatus, more: Partial<SharedSeason> = {}): SharedSeason => ({ id, nameFi, nameEn, startDate, endDate, status, notes: null, version: 1, archivedAt: null, ...more });
const summer = season("s27", "Season 2027", "Satokausi 2027", "2027-06-01", "2027-09-30", "UPCOMING");
const winter = season("s26", "Season 2026", "Satokausi 2026", "2026-12-20", "2027-02-15", "ACTIVE");
const old = season("s25", "Season 2025", "Satokausi 2025", "2025-06-01", "2025-09-30", "COMPLETED", { archivedAt: "2025-12-01T10:00:00.000Z" });

function berry(id: string, nameEn: string, nameFi: string, color: ProductColor, startDate: string, endDate: string, target: number | null, missing: SaleGap[], more: Partial<SeasonAssignment> = {}): SeasonAssignment {
  return {
    id: `h-${id}`, productId: id, product: { id, nameEn, nameFi, color }, startDate, endDate, status: "UPCOMING", effectiveStatus: "UPCOMING", sale: { state: missing[0] ?? "ON_SALE", missing }, salePeriods: missing.includes("NO_CAPACITY") ? [] : [{ startDate, endDate }], closedDays: [], targetVolumeMl: target && target * 1000, notes: null, version: 1, archivedAt: null,
    plannedVolumeMl: missing.includes("NO_CAPACITY") ? 0 : 420_000, lastPlannedDate: missing.includes("NO_CAPACITY") ? null : endDate, reservedVolumeMl: missing.includes("NO_CAPACITY") ? 0 : 60_000, orderMetrics: { orderCount: 6, orderedVolumeMl: 60_000, fulfilledVolumeMl: 0 },
    usage: { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0, orderDays: null }, otherHarvests: [], ...more,
  };
}
const berries = (steps: SaleGap[], more: Partial<SeasonAssignment> = {}) => [
  berry("cloudberry", "Cloudberry", "Lakka", "amber", "2027-07-01", "2027-07-20", 150, steps, more),
  berry("raspberry", "Raspberry", "Vadelma", "pink", "2027-07-05", "2027-08-10", 400, [...steps, "NO_CAPACITY"], more),
  berry("blueberry", "Blueberry", "Mustikka", "blue", "2027-07-10", "2027-08-31", 900, steps, more),
  berry("lingonberry", "Lingonberry", "Puolukka", "red", "2027-08-20", "2027-09-25", 500, steps, more),
];
const running = berries([], { status: "ACTIVE", effectiveStatus: "ACTIVE" });

function detailOf(one: SharedSeason, assignments: SeasonAssignment[]): SeasonDetail {
  const targeted = assignments.filter((row) => row.targetVolumeMl !== null);
  return { season: one, assignments, peopleWaiting: 3, totals: { harvestCount: assignments.length, targetCount: targeted.length, targetVolumeMl: targeted.reduce((sum, row) => sum + row.targetVolumeMl!, 0), reservedVolumeMl: 180_000, orderMetrics: { orderCount: 18, orderedVolumeMl: 180_000, fulfilledVolumeMl: 0, fulfilledTowardsTargetMl: 0 } } };
}
const listed = (one: SharedSeason, productCount: number, pausedCount = 0): SeasonListItem => ({ ...one, productCount, pausedCount, progress: { targetCount: productCount, targetVolumeMl: 1_950_000, fulfilledTowardsTargetMl: 0 } });
const options = berries([]).map(({ product }) => ({ ...product!, harvests: product!.id === "raspberry" ? [{ startDate: "2027-06-20", endDate: "2027-06-30", seasonName: "Early summer" }] : product!.id === "cloudberry" ? [{ startDate: "2027-05-01", endDate: "2027-10-15", seasonName: "Long season" }] : [], legacyReservations: product!.id === "blueberry" ? [{ date: "2027-07-10", reservedMl: 6000, remainingMl: 4000 }] : [] }));
const harvests = ([
  { ...running[2], season: { ...summer, status: "PAUSED", pauseReason: "Heavy rain this week" }, sale: { state: "SEASON_PAUSED", missing: ["SEASON_PAUSED", "NO_CAPACITY"] }, nameFi: "", nameEn: "" },
  { ...running[2], id: "h-winter", startDate: "2026-12-20", endDate: "2027-02-15", season: winter, nameFi: "", nameEn: "", targetVolumeMl: null },
] satisfies Array<ProductHarvest & { product: unknown }>) as ProductHarvest[];

const early = { assignmentId: "h1", version: 1, startDate: "2026-07-01", endDate: "2026-08-20", season: { id: "s1", nameFi: "Kesä 2026", nameEn: "Summer 2026" }, archived: false };
const late = { ...early, assignmentId: "h2", startDate: "2026-08-10", endDate: "2026-10-15", season: { id: "s2", nameFi: "Loppukesä 2026", nameEn: "Late summer 2026" } };
const toReview = (id: string, more = {}) => ({ id, version: 1, publicReference: id, productId: "blueberry", productNameEn: "Blueberry", productNameFi: "Mustikka", fulfillmentDate: "2026-08-14", volumeMl: 5000, status: "PICKED_UP", historicalEntry: true, reason: null, finishFirst: false, originalAssignmentId: null, linkedAssignmentId: null, current: null, options: [early], ...more });
const reviews: Record<string, object[]> = {
  SUGGESTED: [toReview("H-1001"), toReview("H-1002")],
  AMBIGUOUS: [toReview("H-1003", { options: [early, late] })],
  CONFLICT: [toReview("R-1004", { historicalEntry: false, status: "CANCELLED", reason: "OUTSIDE_HARVEST_DATES", originalAssignmentId: "h2", current: late, options: [late] })],
  MISSING: [toReview("H-1005", { reason: "NO_HARVEST", options: [] })],
};
const reviewPage = (group: string) => ({ group, counts: { LINKED: 0, ...Object.fromEntries(Object.entries(reviews).map(([name, rows]) => [name, rows.length])) }, page: 1, pageSize: 25, total: reviews[group]?.length ?? 0, totalVolumeMl: 5000 * (reviews[group]?.length ?? 0), products: [{ id: "blueberry", nameFi: "Mustikka", nameEn: "Blueberry" }], orders: reviews[group] ?? [] });

/** Answers the page's requests, because Storybook has no server. */
function answer({ open = detailOf(summer, berries(["SEASON_NOT_STARTED", "HARVEST_NOT_STARTED"])), seasons = [listed(summer, 4), listed(winter, 4), listed(old, 3)], fails = false, waits = false, refuses }: { open?: SeasonDetail; seasons?: SeasonListItem[]; fails?: boolean; /** The seasons themselves load. */ waits?: boolean; refuses?: object } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const { pathname, searchParams } = new URL(String(input), window.location.origin);
      if (!pathname.startsWith("/api/admin/")) return original(input, init);
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      if (init?.method && init.method !== "GET") return refuses ? Response.json(refuses, { status: 409 }) : Response.json({ data: { ...open.season, season: open.season } });
      if (pathname.includes("/products/") && pathname.endsWith("/seasons")) return Response.json({ data: harvests });
      if (pathname.includes("/products/")) return Response.json({ data: { availabilityDays: 40, plannedVolumeMl: 420_000, reservedVolumeMl: 60_000, remainingVolumeMl: 360_000, orderCount: 6, orderedVolumeMl: 60_000, fulfilledVolumeMl: 0 } });
      if (pathname.endsWith("/preview")) return Response.json({ data: reviewPage(searchParams.get("group")!) });
      if (pathname.endsWith("/count")) return Response.json({ data: { waiting: 38 } });
      if (pathname.endsWith("/product-options")) return Response.json({ data: options });
      if (pathname.endsWith("/api/admin/seasons")) return Response.json({ data: seasons });
      if (waits) return new Promise(() => {});
      return Response.json({ data: pathname.endsWith("/s26") ? detailOf(winter, running.map((row) => ({ ...row, startDate: "2026-12-20", endDate: "2027-02-15" }))) : open });
    };
    return () => { window.fetch = original; };
  };
}
const at = (query: Record<string, string> = {}) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/seasons", query } } });
const all: SeasonAccess = { canManage: true, canPlanCapacity: true, canLinkOrders: true, moduleAccess: {} };
const readOnly: SeasonAccess = { canManage: false, canPlanCapacity: false, canLinkOrders: false, moduleAccess: { orders: false, availability: false } };
const Frame = ({ title = "Seasons", children }: { title?: string; children: ReactNode }) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><h1 className="ui-header-title">{title}</h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}>{children}</div></div><AdminToastRegion className={adminFont.variable} /></>;
const page = (access = all, enforced = true) => <Frame><SeasonsWorkspace access={access} enforced={enforced} today={TODAY} /></Frame>;

const meta = { title: "Admin / Seasons", parameters: { layout: "fullscreen", ...at({ open: "s27" }) }, beforeEach: answer() } satisfies Meta;
export default meta;
type Story = StoryObj;
export const Upcoming: Story = { render: () => page() };
export const Empty: Story = { render: () => page(), beforeEach: answer({ open: detailOf(summer, []) }) };
export const Running: Story = { render: () => page(), parameters: at({ open: "s26" }) };
export const Paused: Story = { render: () => page(), beforeEach: answer({ open: detailOf({ ...summer, status: "PAUSED", pauseReason: "heavy rain this week" }, berries(["SEASON_PAUSED"], { status: "ACTIVE" })) }) };
export const Ended: Story = { render: () => page(), beforeEach: answer({ open: detailOf({ ...summer, startDate: "2026-06-01", endDate: "2026-09-30", status: "ACTIVE" }, berries([], { status: "ACTIVE", usage: { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 4, plannedDays: 0, orderDays: null } }).map((row) => ({ ...row, startDate: row.startDate.replace("2027", "2026"), endDate: row.endDate.replace("2027", "2026"), sale: { state: "ENDED", missing: [] } }))) }) };
export const Completed: Story = { render: () => page(), beforeEach: answer({ open: detailOf({ ...summer, status: "COMPLETED" }, berries([], { status: "COMPLETED", effectiveStatus: "COMPLETED" })) }) };
/** Seasons do not control sales yet. */
export const NotEnforced: Story = { render: () => page(all, false), beforeEach: answer({ open: detailOf(summer, berries([])) }) };
export const ViewOnly: Story = { render: () => page(readOnly) };
/** The open season is far down the list (#1070). */
export const ManySeasons: Story = { render: () => page(), parameters: at({ open: "y1960" }), beforeEach: answer({
  open: detailOf(season("y1960", "Season 1960", "Satokausi 1960", "1960-06-01", "1960-09-30", "COMPLETED"), []),
  seasons: [listed(summer, 4), listed(winter, 4), listed(old, 3), ...Array.from({ length: 100 }, (_, index) => 2024 - index).map((year) => listed(season(`y${year}`, `Season ${year}`, `Satokausi ${year}`, `${year}-06-01`, `${year}-09-30`, "COMPLETED"), 4))],
}) };
export const NoSeasons: Story = { render: () => page(), beforeEach: answer({ seasons: [] }), parameters: at() };
export const Loading: Story = { render: () => page(), beforeEach: answer({ waits: true }) };
export const DidNotLoad: Story = { render: () => page(), beforeEach: answer({ fails: true }) };
/** Add raspberry, and the server refuses it. */
export const AddRefused: Story = { render: () => page(), beforeEach: answer({ open: detailOf(summer, []), refuses: { code: "SEASON_WINDOW_CONFLICT", message: "Harvest dates overlap another harvest window of this product", detail: { productId: "raspberry" }, fieldErrors: { startDate: "Overlaps Early summer" } } }) };
/** The Harvest section of a product's page. */
export const OnProduct: Story = { render: () => <Frame><main style={{ padding: 20 }}><section className="ui-product-card"><header><h2>Harvest</h2></header><ProductHarvests productId="blueberry" berry="Blueberry" canManage canPlanCapacity enforced today={TODAY} onChanged={() => {}} onVisibility={() => {}} /></section></main></Frame> };
/** Saving is refused. */
export const ReviewOrders: Story = { render: () => <Frame title="Review orders"><ReconciliationView canReadOrders /></Frame>, parameters: at(), beforeEach: answer({ refuses: { code: "STALE_VERSION", message: "Changed" } }) };
export const ReviewSeveralMatches: Story = { ...ReviewOrders, parameters: at({ group: "AMBIGUOUS" }) };
export const ReviewDateConflict: Story = { ...ReviewOrders, parameters: at({ group: "CONFLICT", open: "R-1004" }) };
