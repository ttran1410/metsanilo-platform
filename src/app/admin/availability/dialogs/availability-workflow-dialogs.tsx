"use client";

import { DateInspectorDrawer, type DateOrdersEntry } from "./date-inspector-drawer";
import { FreezeModal } from "./freeze-modal";
import { bilingualName } from "../../seasons/season-model";
import type { AvailabilityWorkspace } from "@/domain/availability";

type AvailabilityRow = AvailabilityWorkspace["rows"][number];

export function AvailabilityWorkflowDialogs({ inspectingDate, freezingRow, freezingRowSells, capacityMl, reservedMl, soldOut, storedRow, soldOutReason, productName, notice, ordersData, canManage, canSoldOut, cutoffOverride, onCloseInspector, onEditCapacity, onFreeze, onCutoffOverride, onQuickAdjust, quickAdjustDisabled, onCloseFreeze, onConfirmFreeze }: {
  inspectingDate: string | null;
  freezingRow: AvailabilityRow | null;
  freezingRowSells: boolean;
  capacityMl: number;
  reservedMl: number;
  soldOut: boolean;
  storedRow: AvailabilityRow | null;
  soldOutReason?: string | null;
  productName: string;
  notice?: string | null;
  ordersData?: DateOrdersEntry;
  canManage: boolean;
  canSoldOut: boolean;
  cutoffOverride?: "OPEN" | "CLOSED" | null;
  onCloseInspector: () => void;
  onEditCapacity?: () => void;
  onFreeze: () => void;
  onCutoffOverride?: (value: "OPEN" | "CLOSED" | null) => void;
  onQuickAdjust?: (delta: number) => void;
  quickAdjustDisabled: boolean;
  onCloseFreeze: () => void;
  onConfirmFreeze: (reason: string) => void;
}) {
  return <>
    {inspectingDate && <DateInspectorDrawer date={inspectingDate} capacityMl={capacityMl} reservedMl={reservedMl} soldOut={soldOut} storedRow={storedRow && { capacityMl: storedRow.availability.capacityMl, reservedMl: storedRow.availability.reservedMl, soldOut: storedRow.soldOut }} soldOutReason={soldOutReason} productName={productName} notice={notice} ordersData={ordersData} canManage={canManage} canSoldOut={canSoldOut} onClose={onCloseInspector} onEditCapacity={onEditCapacity} onFreeze={onFreeze} cutoffOverride={cutoffOverride} onCutoffOverride={onCutoffOverride} onQuickAdjust={onQuickAdjust} quickAdjustDisabled={quickAdjustDisabled} />}
    {freezingRow && <FreezeModal date={freezingRow.availability.businessDate} productName={bilingualName(freezingRow.product)} sells={freezingRowSells} mode={freezingRow.soldOut ? "reopen" : "freeze"} initialReason={freezingRow.availability.manualSoldOutReason ?? undefined} onClose={onCloseFreeze} onConfirm={onConfirmFreeze} />}
  </>;
}
