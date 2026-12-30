"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { OrderDeletion } from "@/domain/order-deletion";
import type { AdminOrder } from "../types/admin-order";
import { readAdminResponse } from "@/app/admin/shared/admin-response";

export type BatchAction = "archive" | "unarchive" | "delete";
export type BatchOutcome = { id: string; reference?: string; status: "succeeded" | "already_done" | "skipped" | "failed" | "not_processed"; reason?: string };
export type BulkActionNotice = { action: BatchAction; summary: string; tone: "success" | "warning" | "error"; outcomes: BatchOutcome[] };

function parseOutcomes(data: unknown): BatchOutcome[] {
  if (!data || typeof data !== "object" || !Array.isArray((data as { outcomes?: unknown }).outcomes)) {
    throw new Error("Batch operation returned an invalid result.");
  }
  return (data as { outcomes: BatchOutcome[] }).outcomes;
}

/** What a batch did to an order that succeeded, such as "Archived". */
function batchActionLabel(action: BatchAction) {
  return { archive: "Archived", unarchive: "Restored", delete: "Deleted" }[action];
}

export function createBatchNotice(action: BatchAction, outcomes: BatchOutcome[]): BulkActionNotice {
  const counts = { succeeded: 0, already_done: 0, skipped: 0, failed: 0, not_processed: 0 };
  for (const outcome of outcomes) counts[outcome.status] += 1;

  const actionLabel = batchActionLabel(action);
  const summary = [
    counts.succeeded > 0 ? `${actionLabel} ${counts.succeeded}` : "",
    counts.already_done > 0 ? `Already done ${counts.already_done}` : "",
    counts.skipped > 0 ? `Skipped ${counts.skipped}` : "",
    counts.failed > 0 ? `Failed ${counts.failed}` : "",
    counts.not_processed > 0 ? `Not processed ${counts.not_processed}` : "",
  ].filter(Boolean).join(" · ") || "No orders were processed";
  const tone = counts.failed > 0 || counts.not_processed > 0 ? "error" : counts.skipped > 0 ? "warning" : "success";

  return { action, summary, tone, outcomes };
}

function completedIds(outcomes: BatchOutcome[]) {
  return new Set(outcomes
    .filter((outcome) => outcome.status === "succeeded" || outcome.status === "already_done")
    .map((outcome) => outcome.id));
}

export function useOrderBulkActionController({ selected, pendingDelete, onSelectedChange, onDeletePendingClear, onDeletingChange, onArchivingChange, onBatchResult, onError, refresh }: { selected: string[]; pendingDelete: { deletable: AdminOrder[]; skippedPaid: AdminOrder[] } | null; onSelectedChange: Dispatch<SetStateAction<string[]>>; onDeletePendingClear: () => void; onDeletingChange: (value: boolean) => void; onArchivingChange: (value: boolean) => void; onBatchResult: (result: BulkActionNotice) => void; onError: (message: string) => void; refresh: () => Promise<void> }) {
  const confirmDelete = useCallback(async ({ publicReference, reason }: OrderDeletion) => {
    // One order at a time: the typed number belongs to one order.
    const order = pendingDelete?.deletable[0];
    if (!pendingDelete || !order) return;
    onDeletingChange(true);
    try {
      const response = await fetch("/api/admin/orders/batch-delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orders: [{ id: order.id, publicReference }], reason }) });
      const body = await readAdminResponse(response);
      if (!response.ok) throw new Error(body.message ?? "Batch delete failed.");
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onDeletePendingClear();
      const skippedPaid = pendingDelete.skippedPaid.map((order) => ({ id: order.id, status: "skipped" as const, reason: "Orders with remaining payments cannot be deleted." }));
      onBatchResult(createBatchNotice("delete", [...outcomes, ...skippedPaid]));
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Batch delete failed.");
    } finally {
      onDeletingChange(false);
    }
  }, [onBatchResult, onDeletePendingClear, onDeletingChange, onError, onSelectedChange, pendingDelete, refresh]);

  const archive = useCallback(async (action: "archive" | "unarchive") => {
    if (selected.length === 0) return;
    onArchivingChange(true);
    try {
      const response = await fetch("/api/admin/orders/batch-archive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: selected, action }) });
      const body = await readAdminResponse(response);
      if (!response.ok) throw new Error(body.message ?? "Batch archive operation failed.");
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onBatchResult(createBatchNotice(action, outcomes));
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Batch archive operation failed.");
    } finally {
      onArchivingChange(false);
    }
  }, [onArchivingChange, onBatchResult, onError, onSelectedChange, refresh, selected]);

  return { confirmDelete, archive };
}
