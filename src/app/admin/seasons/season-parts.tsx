import type { ReactNode } from "react";
import { Archive, CalendarClock, CircleCheck, EyeOff, Flag, Pause, TriangleAlert, type LucideIcon } from "lucide-react";
import type { HarvestSale, SaleGap } from "@/domain/harvest-sale-state";
import { shortRange } from "../availability/day-model";
import { AdminBadge, AdminButtonLink } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import type { ActionMenuItem } from "../ui/admin-row-action-menu";
import { hasEnded, SALE_GAP_REASONS, type DateRange, type SeasonAssignment, type SharedSeason } from "./season-model";

/** What a season and a harvest look like, the same on the season page and on a product's page. */

type State = { tone: "good" | "needs" | "neutral" | "new"; label: string; Icon: LucideIcon };

/** One past its last day says so until staff complete it (#828). */
export function seasonState(season: SharedSeason, today: string): State {
  if (season.archivedAt) return { tone: "neutral", label: "Archived", Icon: Archive };
  if (hasEnded(season, today)) return { tone: "needs", label: `Ended ${shortRange(season.endDate, season.endDate)}`, Icon: Flag };
  return {
    UPCOMING: { tone: "new", label: "Upcoming", Icon: CalendarClock }, ACTIVE: { tone: "good", label: "Active", Icon: CircleCheck },
    PAUSED: { tone: "needs", label: "Paused", Icon: Pause }, COMPLETED: { tone: "neutral", label: "Completed", Icon: Flag },
  }[season.status] as State;
}

const GAP_LABELS: Record<SaleGap, string> = {
  NO_SEASON: "Not in a season", SEASON_NOT_STARTED: "Ready", SEASON_PAUSED: "Paused", HARVEST_NOT_STARTED: "Not started", HARVEST_PAUSED: "Paused",
  NO_CAPACITY: "No litres planned", NO_OPEN_DAY: "Full or closed", PRODUCT_INACTIVE: "Product archived", NO_PACKAGE: "No package", STAFF_ONLY: "Staff orders only", SHOP_PAUSED: "Web shop paused",
};

/** Whether customers can order it now (#820). Before its season starts, what matters is what else is missing. */
export function harvestState({ state, missing }: HarvestSale): State {
  if (state === "ON_SALE") return { tone: "good", label: "On sale", Icon: CircleCheck };
  if (state === "ARCHIVED") return { tone: "neutral", label: "Archived", Icon: Archive };
  if (state === "COMPLETED" || state === "ENDED") return { tone: "neutral", label: state === "ENDED" ? "Ended" : "Completed", Icon: Flag };
  const waits = missing.includes("SEASON_NOT_STARTED");
  // Starting the season offers to start its harvests too.
  const gap = missing.find((step) => !waits || (step !== "SEASON_NOT_STARTED" && step !== "HARVEST_NOT_STARTED"));
  if (!gap) return { tone: "good", label: GAP_LABELS.SEASON_NOT_STARTED, Icon: CircleCheck };
  if (gap === "STAFF_ONLY") return { tone: "neutral", label: GAP_LABELS[gap], Icon: EyeOff };
  return { tone: "needs", label: GAP_LABELS[gap], Icon: gap === "SEASON_PAUSED" || gap === "HARVEST_PAUSED" ? Pause : TriangleAlert };
}

export function StateBadge({ state: { tone, label, Icon } }: { state: State }) {
  return <AdminBadge tone={tone} icon={<Icon aria-hidden="true" />}>{label}</AdminBadge>;
}

/** Everything that stops customers from ordering, first thing to do first; `action` returns the step's button for staff who may do it. */
export function HarvestSteps({ name, sale, action }: { name: string; sale: HarvestSale; action: (step: SaleGap) => ReactNode }) {
  if (!sale.missing.length) return null;
  return <div className="ui-harvest-steps">
    <h4>Customers cannot order it now</h4>
    <ol aria-label={`${name}: what stops orders`}>{sale.missing.map((step) => <li key={step}><TriangleAlert aria-hidden="true" /><span>{SALE_GAP_REASONS[step].replace(/^./, (first) => first.toUpperCase())}</span>{action(step)}</li>)}</ol>
  </div>;
}

/** Why sales are paused, while they are (#779). */
export function PauseNote({ title, record }: { title: string; record: Pick<SeasonAssignment, "status" | "archivedAt" | "pauseReason"> }) {
  if (record.status !== "PAUSED" || record.archivedAt) return null;
  return <AdminNote kind="blocking-warning" title={title} text={record.pauseReason ? `Reason: ${record.pauseReason}` : "No reason was recorded."} />;
}

/** Before staff complete a season or a harvest: its people who wait for any new day lose their places then (#1464). It only warns. */
export function PeopleWaitingNote({ count, productId }: { count: number | null | undefined; productId?: string }) {
  if (!count) return null;
  return <AdminNote kind="blocking-warning" title={count === 1 ? "1 person still waits for new days." : `${count} people still wait for new days.`} text={`Completing deletes their ${count === 1 ? "place" : "places"} on the waiting list.`}
    action={<AdminButtonLink size="small" href={`/admin/waiting-list${productId ? `?productId=${encodeURIComponent(productId)}` : ""}`}>Open waiting list</AdminButtonLink>} />;
}

export function Figures({ label, rows }: { label: string; rows: Array<[string, string]> }) {
  return <dl className="ui-season-figures" aria-label={label}>{rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>;
}

type HarvestActions = Record<"edit" | "pause" | "start" | "archive" | "remove", () => void>;
/** What staff may do with one harvest. One that sold orders can only be archived, so it offers no removal. `editable`: its season is not archived. */
export function harvestMenu(harvest: Omit<SeasonAssignment, "product">, { editable, removeLabel, on }: { editable: boolean; removeLabel: string; on: HarvestActions }): ActionMenuItem[] {
  const open = !harvest.archivedAt;
  return [
    ...(editable && open ? [
      { id: "edit", label: "Edit days", onClick: on.edit },
      ...(harvest.status === "ACTIVE" ? [{ id: "pause", label: "Pause harvest", onClick: on.pause }] : harvest.status !== "COMPLETED" ? [{ id: "start", label: startHarvestLabel(harvest), onClick: on.start }] : []),
    ] : []),
    ...(open ? [{ id: "archive", label: "Archive harvest", danger: true, onClick: on.archive }] : []),
    ...(editable && !harvest.usage?.hasSales ? [{ id: "remove", label: removeLabel, danger: true, onClick: on.remove }] : []),
  ];
}
export const startHarvestLabel = ({ status }: Pick<SeasonAssignment, "status">) => status === "PAUSED" ? "Resume harvest" : "Start harvest";

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** It has days with litres, and days without them between its first and last day (#1248). */
export const sellsOnSomeDays = ({ startDate, endDate, salePeriods }: DateRange & Pick<SeasonAssignment, "salePeriods">) =>
  salePeriods.length > 0 && !(salePeriods.length === 1 && salePeriods[0].startDate <= startDate && salePeriods[0].endDate >= endDate);

/** Its selling periods filled in its bar, the days between them striped by the bar itself. Periods lie inside the harvest. */
export function SalePeriodMarks({ harvest: { startDate, endDate, salePeriods } }: { harvest: DateRange & Pick<SeasonAssignment, "salePeriods"> }) {
  const percent = (days: number) => `${(days * 100) / (dayNumber(endDate) - dayNumber(startDate) + 1)}%`;
  return salePeriods.map(({ startDate: from, endDate: to }) => <b key={from} className="ui-season-period" aria-hidden="true" style={{ left: percent(dayNumber(from) - dayNumber(startDate)), width: percent(dayNumber(to) - dayNumber(from) + 1) }} />);
}

/** What the filled and the striped parts of a bar mean. */
export const SalePeriodsKey = () => <p className="ui-season-key"><span><i data-kind="period" aria-hidden="true" />Selling period: days with litres</span><span><i data-kind="closed" aria-hidden="true" />No litres: closed</span></p>;
