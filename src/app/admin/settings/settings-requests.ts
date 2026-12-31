import type { SettingsConflict } from "@/domain/settings-conflict";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { fieldId, fieldLabel, PARTS, phoneWithCode, priceCents, rowKey, type Change, type Method, type PickerPrice, type Place, type SettingsPart, type SettingsRows, type SettingsState, type ShopSettings } from "./settings-model";

const PATHS: Record<SettingsPart, string> = { shop: "/api/admin/shop-settings", methods: "/api/admin/payment-methods", places: "/api/admin/fulfillment-locations", sources: "/api/admin/order-sources", prices: "/api/admin/picker-prices", pickerLevels: "/api/admin/picker-prices/levels" };

/** How the API names the fields that the page names otherwise. */
const API_FIELDS: Partial<Record<SettingsPart, Record<string, string>>> = { prices: { cleanCents: "clean", needsCleaningCents: "needsCleaning" } };
const pageField = (part: SettingsPart, field: string) => API_FIELDS[part]?.[field] ?? field;

type PriceAnswer = Omit<PickerPrice, "clean" | "needsCleaning"> & { cleanCents: number | null; needsCleaningCents: number | null };
/** The API leaves an unwritten note `null`, and a field shows it as empty. Prices come in cents and are shown as typed. */
function readRow<Part extends SettingsPart>(part: Part, row: SettingsRows[Part]): SettingsRows[Part] {
  if (part === "prices") {
    const { productId, nameEn, color, cleanCents, needsCleaningCents, version, updatedAt } = row as unknown as PriceAnswer;
    // Always with cents, as in the picture: 2,00 beside 2,50.
    const text = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2).replace(".", ",");
    return { productId, nameEn, color, clean: text(cleanCents), needsCleaning: text(needsCleaningCents), version, updatedAt } satisfies PickerPrice as SettingsRows[Part];
  }
  return part === "methods" ? { ...row, instructionsFi: (row as Method).instructionsFi ?? "", instructionsEn: (row as Method).instructionsEn ?? "" } : row;
}
export async function loadPart<Part extends SettingsPart>(part: Part): Promise<SettingsRows[Part][]> {
  const data = await adminRequest<SettingsRows[Part] | SettingsRows[Part][]>(PATHS[part], { cache: "no-store" });
  return (Array.isArray(data) ? data : [data]).map((row) => readRow(part, row));
}

const send = <Answer>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
export const addRecord = <Answer>(part: "places" | "sources", values: unknown) => send<Answer>(PATHS[part], "POST", values);
export const deleteRecord = (part: "places" | "sources", id: string) => send<unknown>(`${PATHS[part]}/${encodeURIComponent(id)}`, "DELETE");

/** The changes of one record: one request. */
export type RecordChanges = { part: SettingsPart; key: string; changes: Change[]; values: Record<string, unknown> };

/**
 * In the order the server accepts: a method is turned on before the last other one goes off, and a place becomes the
 * default after the old default has its own changes.
 */
export function recordsToSave(changes: Change[]): RecordChanges[] {
  const records = new Map<string, RecordChanges>();
  for (const change of changes) {
    const id = `${change.part}/${change.key}`;
    const record = records.get(id) ?? { part: change.part, key: change.key, changes: [], values: {} };
    record.changes.push(change);
    record.values[change.field] = change.value;
    records.set(id, record);
  }
  const rank = ({ part, values }: RecordChanges) => PARTS.indexOf(part) * 3 + (part === "methods" ? values.enabled === true ? 0 : values.enabled === false ? 2 : 1 : values.isDefault === true ? 2 : 1);
  return [...records.values()].sort((a, b) => rank(a) - rank(b));
}

export async function saveRecord({ part, key, values }: RecordChanges, { saved, draft }: SettingsState): Promise<SettingsRows[SettingsPart]> {
  const before = (saved[part] as SettingsRows[SettingsPart][]).find((row) => rowKey(part, row) === key)!;
  if (part === "prices") {
    // Both prices go together: the rule between them is checked on the whole berry.
    const { clean, needsCleaning } = draft.prices!.find((row) => row.productId === key)!;
    const { version, updatedAt } = before as PickerPrice;
    return readRow(part, await send(`${PATHS.prices}/${encodeURIComponent(key)}`, "PUT", { cleanCents: priceCents(clean), needsCleaningCents: priceCents(needsCleaning), expectedVersion: version, ...(updatedAt && { expectedUpdatedAt: updatedAt }) }));
  }
  if (part === "pickerLevels") return send(PATHS.pickerLevels, "PUT", { ...values, expected: Object.fromEntries(Object.keys(values).map((field) => [field, before[field as keyof typeof before]])) });
  if (part === "shop") return send(PATHS.shop, "PUT", { ...values, ...(typeof values.phone === "string" && { phone: phoneWithCode(values.phone, before as ShopSettings) }), expected: Object.fromEntries(Object.keys(values).map((field) => [field, before[field as keyof typeof before]])) });
  const expectedUpdatedAt = (before as Place).updatedAt;
  if (part !== "methods") return send(`${PATHS[part]}/${encodeURIComponent(key)}`, "PATCH", { ...values, expectedUpdatedAt });
  const { enabled } = draft.methods!.find(({ method }) => method === key)!;
  return readRow(part, await send(`${PATHS.methods}/${key}`, "PUT", { enabled, ...values, expectedUpdatedAt }));
}

/** Why a record was not saved. `unknown`: no usable answer came, so it may have been. */
export type SaveProblem = { kind: "fields"; errors: Record<string, string> } | { kind: "conflict"; text: string; fields: string[] } | { kind: "refused"; text: string } | { kind: "unknown" };

export function problemOf(error: unknown, { part, key }: Pick<RecordChanges, "part" | "key">, { saved }: SettingsState): SaveProblem {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { kind: "unknown" };
  if (error.fieldErrors) return { kind: "fields", errors: Object.fromEntries(Object.entries(error.fieldErrors).map(([field, message]) => [fieldId(part, key, pageField(part, field)), message])) };
  if (error.code !== "STALE_VERSION") return { kind: "refused", text: `${error.message.replace(/\.$/, "")}.` };
  const { changedFields: apiFields = [], updatedBy, updatedAt } = (error.detail ?? {}) as Partial<SettingsConflict>;
  const changedFields = apiFields.map((field) => pageField(part, field));
  const row = (saved[part] as SettingsRows[SettingsPart][]).find((other) => rowKey(part, other) === key)!;
  const names = changedFields.map((field) => fieldLabel(part, row, field)).join(", ");
  return { kind: "conflict", fields: changedFields, text: `${updatedBy ?? "Somebody else"} changed ${names || "the same settings"}${updatedAt ? ` (${orderMoment(updatedAt)})` : ""}.` };
}
