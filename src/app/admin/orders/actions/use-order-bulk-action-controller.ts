"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { AdminOrder } from "../types/admin-order";

type BatchOutcome = { id: string; status: "succeeded" | "already_done" | "skipped" | "failed" | "not_processed"; reason?: string };

function parseOutcomes(data: unknown): BatchOutcome[] {
  if (!data || typeof data !== "object" || !Array.isArray((data as { outcomes?: unknown }).outcomes)) {
    throw new Error("Batch operation returned an invalid result.");
  }
  return (data as { outcomes: BatchOutcome[] }).outcomes;
}

function formatOutcomes(outcomes: BatchOutcome[]) {
  return outcomes.map((outcome) => `${outcome.id}: ${outcome.status}${outcome.reason ? ` (${outcome.reason})` : ""}`).join("; ");
}

function completedIds(outcomes: BatchOutcome[]) {
  return new Set(outcomes
    .filter((outcome) => outcome.status === "succeeded" || outcome.status === "already_done")
    .map((outcome) => outcome.id));
}

export function useOrderBulkActionController({ selected, pendingDelete, onSelectedChange, onDeletePendingClear, onDeletingChange, onArchivingChange, onNotice, onError, refresh }: { selected: string[]; pendingDelete: { deletable: AdminOrder[]; skippedPaid: AdminOrder[] } | null; onSelectedChange: Dispatch<SetStateAction<string[]>>; onDeletePendingClear: () => void; onDeletingChange: (value: boolean) => void; onArchivingChange: (value: boolean) => void; onNotice: (message: string) => void; onError: (message: string) => void; refresh: () => Promise<void> }) {
  const confirmDelete = useCallback(async () => {
    if (!pendingDelete || pendingDelete.deletable.length === 0) return;
    onDeletingChange(true);
    try {
      const response = await fetch("/api/admin/orders/batch-delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: pendingDelete.deletable.map((order) => order.id) }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? "Batch delete failed.");
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onDeletePendingClear();
      const skippedPaid = pendingDelete.skippedPaid.map((order) => ({ id: order.id, status: "skipped" as const, reason: "Orders with remaining payments cannot be deleted." }));
      onNotice(`Batch delete results: ${formatOutcomes([...outcomes, ...skippedPaid])}`);
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Batch delete failed.");
    } finally {
      onDeletingChange(false);
    }
  }, [onDeletePendingClear, onDeletingChange, onError, onNotice, onSelectedChange, pendingDelete, refresh]);

  const archive = useCallback(async (action: "archive" | "unarchive") => {
    if (selected.length === 0) return;
    onArchivingChange(true);
    try {
      const response = await fetch("/api/admin/orders/batch-archive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: selected, action }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? "Batch archive operation failed.");
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onNotice(`Batch ${action} results: ${formatOutcomes(outcomes)}`);
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "Batch archive operation failed.");
    } finally {
      onArchivingChange(false);
    }
  }, [onArchivingChange, onError, onNotice, onSelectedChange, refresh, selected]);

  return { confirmDelete, archive };
}
