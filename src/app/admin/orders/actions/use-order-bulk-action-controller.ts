"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { OrderDeletion } from "@/domain/order-deletion";
import type { AdminOrder } from "../types/admin-order";
import { AdminRequestError, readAdminResponse } from "@/app/admin/shared/admin-response";
import { checkAdminConnection } from "@/app/admin/ui/admin-connection-bar";

export type BatchAction = "archive" | "unarchive" | "delete";
export type BatchOutcome = { id: string; reference?: string; status: "succeeded" | "already_done" | "skipped" | "failed" | "not_processed"; reason?: string };
export type BatchFailure = { title: string; text: string };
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

/** Only a refusal from the shop itself says that nothing changed. Without a clear answer the orders may have changed, so the open screens load again. */
function batchFailure(action: BatchAction, error: unknown): BatchFailure {
  if (error instanceof AdminRequestError && error.status < 500 && error.code) return { title: "Nothing was changed.", text: error.message };
  window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  void checkAdminConnection();
  return { title: `It is not known if ${{ archive: "the orders were archived", unarchive: "the orders were taken out of the archive", delete: "the order was deleted" }[action]}.`, text: "The shop did not answer clearly. Check the orders before you try again." };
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

export function useOrderBulkActionController({ selected, pendingDelete, onSelectedChange, onDeletePendingClear, onDeletingChange, onArchivingChange, onBatchResult, onError, refresh }: { selected: string[]; pendingDelete: { deletable: AdminOrder[]; skippedPaid: AdminOrder[] } | null; onSelectedChange: Dispatch<SetStateAction<string[]>>; onDeletePendingClear: () => void; onDeletingChange: (value: boolean) => void; onArchivingChange: (value: boolean) => void; onBatchResult: (result: BulkActionNotice) => void; onError: (failure: BatchFailure) => void; refresh: () => Promise<void> }) {
  const confirmDelete = useCallback(async ({ publicReference, reason }: OrderDeletion) => {
    // One order at a time: the typed number belongs to one order.
    const order = pendingDelete?.deletable[0];
    if (!pendingDelete || !order) return;
    onDeletingChange(true);
    try {
      const response = await fetch("/api/admin/orders/batch-delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orders: [{ id: order.id, publicReference }], reason }) });
      const body = await readAdminResponse(response);
      if (!response.ok) throw new AdminRequestError(body.message ?? "Batch delete failed.", response.status, body.code, body.correlationId);
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onDeletePendingClear();
      const skippedPaid = pendingDelete.skippedPaid.map((order) => ({ id: order.id, status: "skipped" as const, reason: "The order was paid, so it stays in the sales. Cancel or archive it instead." }));
      onBatchResult(createBatchNotice("delete", [...outcomes, ...skippedPaid]));
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(batchFailure("delete", error));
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
      if (!response.ok) throw new AdminRequestError(body.message ?? "Batch archive operation failed.", response.status, body.code, body.correlationId);
      const outcomes = parseOutcomes(body.data);
      const completed = completedIds(outcomes);
      onSelectedChange((currentSelected) => currentSelected.filter((id) => !completed.has(id)));
      onBatchResult(createBatchNotice(action, outcomes));
      if (outcomes.some((outcome) => outcome.status === "succeeded")) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        await refresh();
      }
    } catch (error) {
      onError(batchFailure(action, error));
    } finally {
      onArchivingChange(false);
    }
  }, [onArchivingChange, onBatchResult, onError, onSelectedChange, refresh, selected]);

  return { confirmDelete, archive };
}
