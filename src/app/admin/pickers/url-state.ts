import { PICKER_TIMES, PICKER_VIEWS, type PickerTime, type PickerView } from "@/domain/picker-values";
import type { AdminListAddress } from "../shared/use-admin-list";

export type PickersAddress = AdminListAddress<PickerView, "canCome" | "car">;

export const CAN_COME_OPTIONS = [{ value: "weekdays", label: "Weekdays" }, { value: "evenings", label: "Evenings" }, { value: "weekends", label: "Weekends" }] as const satisfies ReadonlyArray<{ value: PickerTime; label: string }>;
export const CAR_OPTIONS = [{ value: "yes", label: "Has a car" }, { value: "no", label: "No car" }];

export const PICKERS_ADDRESS = { views: PICKER_VIEWS, filters: { canCome: PICKER_TIMES, car: ["yes", "no"] } };

export function pickersRequestPath({ view, q, filters, page, pageSize }: PickersAddress) {
  const values: Record<string, string> = { q: q.trim(), view: view === "all" ? "" : view, canCome: filters.canCome, car: filters.car, page: page > 1 ? String(page) : "", pageSize: String(pageSize) };
  return `/api/admin/pickers?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`;
}
