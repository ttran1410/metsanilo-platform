"use client";

import { type ReactNode } from "react";
import { AdminConfirmDialog, AdminNotice, AdminStatusBadge } from "../presentation";
import type { AssignmentValues } from "./season-forms";
import { removalBlockers, SALE_DATES_WARNING, SALE_GAP_REASONS, SALE_STATE_LABELS, type SeasonAssignment, type SeasonStatus } from "./season-model";

// One harvest looks and closes the same from its season and from its product.

type Harvest = Omit<SeasonAssignment, "product">;

type SaleStep = Harvest["sale"]["missing"][number];

/** Whether customers can order the harvest now (#820). */
export function HarvestSaleBadge({ sale }: { sale: Harvest["sale"] }) {
  const tone = sale.state === "ON_SALE" ? "ACTIVE" : !sale.missing.length ? sale.state : sale.state === "SEASON_NOT_STARTED" || sale.state === "HARVEST_NOT_STARTED" ? "UPCOMING" : "PAUSED";
  return <AdminStatusBadge status={tone} label={SALE_STATE_LABELS[sale.state]} />;
}

/** Everything that stops customers from ordering, first thing to do first; `action` returns the step's button for staff who may do it. */
export function HarvestSaleSteps({ name, sale, action }: { name: string; sale: Harvest["sale"]; action: (step: SaleStep) => ReactNode }) {
  if (!sale.missing.length) return null;
  return <div className="grid gap-2 text-sm">
    <p className="font-bold">Customers cannot order this now</p>
    <ol className="grid gap-2" aria-label={`${name}: what stops orders`}>{sale.missing.map((step) => <li key={step} className="flex flex-wrap items-center justify-between gap-2"><span>{SALE_GAP_REASONS[step].replace(/^./, (first) => first.toUpperCase())}</span>{action(step)}</li>)}</ol>
  </div>;
}

/** Whether the steps already offer the harvest's activate or resume button. */
export const toggleIsStep = (sale: Harvest["sale"]) => sale.missing.includes("HARVEST_NOT_STARTED") || sale.missing.includes("HARVEST_PAUSED");

/** Why sales are paused, while they are (#779). */
export function PauseReason({ label, record }: { label: string; record: Pick<Harvest, "status" | "archivedAt" | "pauseReason"> }) {
  if (record.status !== "PAUSED" || record.archivedAt) return null;
  return <p className="text-sm"><strong>{label} paused:</strong> {record.pauseReason ?? "no reason was recorded."}</p>;
}

/** What the harvest pause dialog says; `name` is the product or the season it is seen from. */
export function pauseHarvestCopy(name: string, enforced: boolean) {
  return {
    title: `Pause the ${name} harvest?`,
    description: `Nobody can place a new order for this product's harvest until you resume it, not even staff by phone. Existing orders can still be fulfilled.${enforced ? "" : ` ${SALE_DATES_WARNING}`}`,
    submitLabel: "Pause harvest",
  };
}

/** Pausing and resuming; null for a completed harvest, which is reopened through its form. */
export function harvestToggle(status: SeasonStatus): { label: string; next: SeasonStatus } | null {
  if (status === "COMPLETED") return null;
  if (status === "ACTIVE") return { label: "Pause harvest", next: "PAUSED" };
  return { label: status === "PAUSED" ? "Resume harvest" : "Activate harvest", next: "ACTIVE" };
}

export function toAssignmentValues(harvest: Harvest): AssignmentValues {
  return { startDate: harvest.startDate, endDate: harvest.endDate, status: harvest.status, targetLitres: harvest.targetVolumeMl === null ? "" : String(harvest.targetVolumeMl / 1000), notes: harvest.notes ?? "" };
}

/** Archive and remove confirmations; they offer no confirm button while orders or capacity stand in the way. */
export function HarvestCloseDialogs({ action, harvest, archiveTitle, remove, enforced, onCancel, onConfirm }: {
  action: "archive" | "remove" | null;
  harvest: Harvest | null;
  archiveTitle: string;
  remove: { title: string; description: string; label: string };
  enforced: boolean;
  onCancel: () => void;
  onConfirm: (action: "archive" | "remove") => Promise<void>;
}) {
  const removalReasons = harvest ? removalBlockers(harvest) : [];
  const archiveBlocked = Boolean(harvest?.usage?.hasUnfinishedOrders);
  const warning = (children: ReactNode) => <div className="mt-4"><AdminNotice tone="warning">{children}</AdminNotice></div>;
  return <>
    <AdminConfirmDialog open={action === "archive"} eyebrow="Harvest" title={archiveTitle} description={`Archiving keeps its dates, orders and capacity for history. It cannot be edited again.${enforced ? " It takes no new orders." : ` ${SALE_DATES_WARNING}`}`} confirmLabel="Archive harvest" destructive blocked={archiveBlocked} onCancel={onCancel} onConfirm={() => onConfirm("archive")}>
      {archiveBlocked && warning("Finish or cancel its open orders first.")}
    </AdminConfirmDialog>
    <AdminConfirmDialog open={action === "remove"} eyebrow="Harvest" title={remove.title} description={`${remove.description}${enforced ? "" : ` ${SALE_DATES_WARNING}`}`} confirmLabel={remove.label} destructive blocked={removalReasons.length > 0} onCancel={onCancel} onConfirm={() => onConfirm("remove")}>
      {removalReasons.length > 0 && warning(`It has ${removalReasons.join(" and ")}, so it cannot be deleted. ${harvest?.usage?.hasOrders ? "Archive the harvest instead to keep its history." : "Set its days to 0 L in Availability first, or archive the harvest."}`)}
    </AdminConfirmDialog>
  </>;
}
