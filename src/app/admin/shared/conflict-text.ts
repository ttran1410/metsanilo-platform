import type { SettingsConflict } from "@/domain/settings-conflict";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminRequestError } from "./admin-response";

/** What somebody else changed, for a save refused as `STALE_VERSION`; undefined for any other error. */
export function conflictOf(error: unknown): SettingsConflict | undefined {
  if (!(error instanceof AdminRequestError) || error.code !== "STALE_VERSION") return undefined;
  return { changedFields: [], updatedBy: null, updatedAt: null, ...(error.detail as Partial<SettingsConflict> | undefined) };
}
/** Who changed what and when, as a sentence. `what` stands for the fields when none is known. */
export function conflictText({ changedFields, updatedBy, updatedAt }: SettingsConflict, labels: Record<string, string>, what = "the same fields") {
  return `${updatedBy ?? "Somebody else"} changed ${[...new Set(changedFields.map((field) => labels[field] ?? field))].join(", ") || what}${updatedAt ? ` (${orderMoment(updatedAt)})` : ""}.`;
}
