import type { PickerStatus } from "@/domain/picker-values";
import type { Picker, PickerDetails } from "@/domain/pickers";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { conflictOf, conflictText } from "../shared/conflict-text";
import type { NoteFailure } from "../shared/record-note";
import type { PickerLink } from "./picker-link";

export const pickerPath = (id: string) => `/api/admin/pickers/${encodeURIComponent(id)}`;
const send = <Answer>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
const read = ({ version, updatedAt }: Partial<Pick<Picker, "version" | "updatedAt">>) => ({ expectedVersion: version, expectedUpdatedAt: updatedAt });

export const loadPicker = (id: string) => adminRequest<Picker>(pickerPath(id), { cache: "no-store" });
export const addPicker = (details: PickerDetails & { confirmedAdultInFinland: boolean }) => send<Picker>("/api/admin/pickers", "POST", details);
export const savePicker = (picker: Picker, details: PickerDetails) => send<Picker>(pickerPath(picker.id), "PATCH", { action: "update", ...details, ...read(picker) });
export const savePickerNote = (id: string, note: string, version: Partial<Pick<Picker, "version" | "updatedAt">>) => send<Picker>(pickerPath(id), "PATCH", { action: "note", note, ...read(version) });
export const movePicker = (picker: Picker, status: PickerStatus) => send<Picker>(pickerPath(picker.id), "PATCH", { action: "status", status, ...read(picker) });
/** Use the answers of a later sign-up, or keep the old ones. */
export const settleAnswers = (picker: Picker, choice: "use" | "keep") => send<Picker>(pickerPath(picker.id), "PATCH", { action: "answers", choice, ...read(picker) });
/** The private link of somebody in the team, made the first time (#1190). `renew` makes a new one and stops the old one. */
export const loadPickerLink = (id: string, renew = false) => send<PickerLink>(`${pickerPath(id)}/link`, "POST", { renew });
export const OLD_PICKERS_PATH = "/api/admin/pickers/old";
export const deleteOldPickers = (old: Array<Pick<Picker, "id" | "version">>) => send<{ deleted: number }>(OLD_PICKERS_PATH, "DELETE", { pickers: old.map(({ id, version }) => ({ id, expectedVersion: version })) });
export const deletePicker = (picker: Picker) => send<{ deleted: true }>(`${pickerPath(picker.id)}?${new URLSearchParams({ expectedVersion: String(picker.version), expectedUpdatedAt: picker.updatedAt })}`, "DELETE");

/** How the conflict message names the fields. */
const PICKER_FIELD_NAMES: Record<string, string> = { name: "name", mobile: "phone", town: "town", weekdays: "when they can come", evenings: "when they can come", weekends: "when they can come", hasCar: "car", experience: "picking before", note: "note", status: "status", message: "message", language: "language", pendingAnswersJson: "new answers", pendingAt: "new answers" };

export type PickerFailure = NoteFailure & { /** The picker who has this number already. */ pickerId?: string };
/** `title` says what did not happen, such as "Not saved.". */
export function pickerFailure(error: unknown, title: string): PickerFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again." };
  const conflict = conflictOf(error);
  const changed = conflict && conflictText(conflict, PICKER_FIELD_NAMES, "this picker");
  const pickerId = (error.detail as { pickerId?: unknown } | undefined)?.pickerId;
  if (error.code === "PICKER_PHONE_TAKEN") return { title, text: "Another picker already has this number.", code: error.code, ...(typeof pickerId === "string" && { pickerId }) };
  if (error.code === "NOT_FOUND") return { title, text: "This picker was deleted.", code: error.code };
  if (error.code === "NO_NEW_ANSWERS") return { title, text: "Somebody else already chose. Close this and look again.", code: error.code };
  if (error.code === "PICKER_NOT_IN_TEAM") return { title, text: "Only people in the team have a private link. Close this and look again.", code: error.code };
  if (error.code === "INVALID_TRANSITION") return { title, text: "Somebody else changed the status. Close this and look again.", code: error.code };
  return { title, text: changed ? `${changed} The latest version did not load. Try again.` : error.message, code: error.code, changed };
}
