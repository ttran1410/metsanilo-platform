import type { CustomerLevelRule } from "@/domain/customer-levels";
import type { PaymentMethod } from "@/domain/payment-methods";
import { CALLING_CODES, readPhone, type PhoneCountry } from "@/domain/phone-number";
import { CORE_ORDER_SOURCE_KEY } from "@/lib/order-sources";
import { fulfillmentLocationUpdate } from "@/app/api/admin/fulfillment-locations/schema";
import { orderSourceUpdate } from "@/app/api/admin/order-sources/schema";
import { shopSettingsFields } from "@/app/api/admin/shop-settings/schema";
import { methodName } from "../orders/detail/payment-method-names";
import type { SettingsSection } from "./url-state";

export type ShopSettings = {
  nameFi: string; nameEn: string; businessName: string; businessId: string; phone: string; email: string; hours: string;
  country: PhoneCountry; /** Empty for none. */ usualCity: string; timezone: string;
  howItWorksVisible: boolean; aboutUsVisible: boolean; reviewsVisible: boolean; active: boolean;
  sameDayCutoffEnabled: boolean; sameDayCutoffTime: string; /** 0 is off. */ refundWindowDays: number;
  customerLevels: CustomerLevelRule;
};
export type Method = { method: PaymentMethod; enabled: boolean; instructionsFi: string; instructionsEn: string; updatedAt: string };
export type Source = { id: string; key: string; labelFi: string; labelEn: string; active: boolean; sortOrder: number; updatedAt: string };
export type Place = { id: string; type: "PICKUP" | "DELIVERY_ORIGIN"; nameFi: string; nameEn: string; address: string; instructionsFi: string; instructionsEn: string; active: boolean; isDefault: boolean; updatedAt: string };

/** What the page loads and saves, each part as rows. The shop is one row. */
export type SettingsRows = { shop: ShopSettings; methods: Method; places: Place; sources: Source };
export type SettingsPart = keyof SettingsRows;
export type Settings = { [Part in SettingsPart]?: SettingsRows[Part][] };
/** `saved` is what the server last said, `draft` is what the page shows. */
export type SettingsState = { saved: Settings; draft: Settings };

type Row = Record<string, unknown>;
export const PARTS: SettingsPart[] = ["shop", "methods", "places", "sources"];
export function rowKey(part: SettingsPart, row: SettingsRows[SettingsPart]) {
  return part === "shop" ? "shop" : part === "methods" ? (row as Method).method : (row as Source | Place).id;
}

/** The fields that can change, with the name a message gives them. */
const FIELDS: { [Part in SettingsPart]: Partial<Record<keyof SettingsRows[Part], string>> } = {
  shop: {
    nameFi: "Name in Finnish", nameEn: "Name in English", businessName: "Legal name", businessId: "Business ID", phone: "Phone", email: "Email", hours: "Opening hours", country: "Country", usualCity: "Usual city", timezone: "Time zone", active: "Taking orders",
    sameDayCutoffEnabled: "Orders for today", sameDayCutoffTime: "Last time for today", refundWindowDays: "Refund window", customerLevels: "Customer levels", howItWorksVisible: "How it works page", reviewsVisible: "Reviews page", aboutUsVisible: "About us page",
  },
  methods: { enabled: "in use", instructionsFi: "Finnish note", instructionsEn: "English note" },
  places: { type: "kind", nameFi: "Name in Finnish", nameEn: "Name in English", address: "address", instructionsFi: "Finnish directions", instructionsEn: "English directions", active: "in use", isDefault: "default" },
  sources: { labelFi: "Name in Finnish", labelEn: "Name in English", key: "code", sortOrder: "place in lists", active: "in use" },
};
const SHOP_SECTIONS: Partial<Record<keyof ShopSettings, SettingsSection>> = {
  sameDayCutoffEnabled: "limits", sameDayCutoffTime: "limits", refundWindowDays: "limits", customerLevels: "levels", howItWorksVisible: "storefront", reviewsVisible: "storefront", aboutUsVisible: "storefront",
};
const PART_SECTIONS: Record<SettingsPart, SettingsSection> = { shop: "identity", methods: "payments", places: "fulfillment", sources: "channels" };

/** The rule for customer levels is one field with four numbers. */
const same = (one: unknown, other: unknown) => one === other || (typeof one === "object" && JSON.stringify(one) === JSON.stringify(other));

/** One changed field. `id` also names its error. */
export type Change = { id: string; part: SettingsPart; key: string; field: string; label: string; value: unknown; section: SettingsSection };
export const fieldId = (part: SettingsPart, key: string, field: string) => `${part}/${key}/${field}`;

function rowName(part: SettingsPart, saved: Row) {
  return part === "shop" ? "" : part === "methods" ? methodName(String(saved.method)) : String(part === "places" ? saved.nameEn : saved.labelEn);
}
export function fieldLabel(part: SettingsPart, saved: SettingsRows[SettingsPart], field: string) {
  const label = (FIELDS[part] as Record<string, string>)[field] ?? field;
  const name = rowName(part, saved as Row);
  return name ? `${name}: ${label}` : label;
}

export function changesOf({ saved, draft }: SettingsState): Change[] {
  return PARTS.flatMap((part) => (draft[part] ?? []).flatMap((row) => {
    const key = rowKey(part, row);
    const before = (saved[part] as SettingsRows[SettingsPart][]).find((other) => rowKey(part, other) === key)!;
    return Object.keys(FIELDS[part]).filter((field) => !same((row as Row)[field], (before as Row)[field])).map((field) => ({
      id: fieldId(part, key, field), part, key, field, label: fieldLabel(part, before, field), value: (row as Row)[field],
      section: part === "shop" ? SHOP_SECTIONS[field as keyof ShopSettings] ?? "identity" : PART_SECTIONS[part],
    }));
  }));
}

/** With the code that the field showed beside it, so that a move of the shop does not make it a number of another country (#1172). A wrong one gets the code too, so it stays wrong. */
export const phoneWithCode = (phone: string, { country }: Pick<ShopSettings, "country">) => readPhone(phone, country).saved ?? (/^\s*(\+|00|$)/.test(phone) ? phone : `+${CALLING_CODES[country]} ${phone}`);

/**
 * Takes in what the server says now and keeps what is still being changed. `rows` is the whole part, or with `one` the
 * rows that changed. A draft value that is in `settled` (by row key) gives way: it was just saved, or somebody else's counts.
 */
export function takeIn<Part extends SettingsPart>(state: SettingsState, part: Part, rows: SettingsRows[Part][], { one = false, settled = {} }: { one?: boolean; settled?: Record<string, Row> } = {}): SettingsState {
  const find = (list: SettingsRows[Part][] | undefined, key: string) => list?.find((row) => rowKey(part, row) === key) as Row | undefined;
  const old = state.saved[part] as SettingsRows[Part][] | undefined;
  const saved = one && old ? old.map((row) => rows.find((next) => rowKey(part, next) === rowKey(part, row)) ?? row) : rows;
  const draft = saved.map((row) => {
    const key = rowKey(part, row);
    const before = find(old, key);
    const typed = find(state.draft[part] as SettingsRows[Part][] | undefined, key);
    if (!before || !typed) return row;
    const own = settled[key] ?? {};
    const kept = Object.keys(FIELDS[part]).filter((field) => !same(typed[field], before[field]) && !(field in own && same(own[field], typed[field])));
    const moved = part === "shop" && before.country !== (row as Row).country;
    return { ...row, ...Object.fromEntries(kept.map((field) => [field, moved && field === "phone" ? phoneWithCode(String(typed.phone), before as ShopSettings) : typed[field]])) };
  });
  return { saved: { ...state.saved, [part]: saved }, draft: { ...state.draft, [part]: draft } };
}

/** A place that is becoming the default takes over from the one of its kind that is now. The server clears that one, so it is no change of its own. */
export function isDefaultPlace(state: SettingsState, place: Place) {
  return place.isDefault && !newDefaults(state, place).length;
}
const newDefaults = ({ saved, draft }: SettingsState, place: Place) => (draft.places ?? []).filter((other) => {
  const before = saved.places?.find(({ id }) => id === other.id);
  return other.id !== place.id && other.type === place.type && other.isDefault && !(before?.isDefault && before.type === other.type);
});
export function setDefaultPlace(state: SettingsState, place: Place, isDefault: boolean): Place[] {
  const others = isDefault ? newDefaults(state, place).map(({ id }) => id) : [];
  return state.draft.places!.map((row) => row.id === place.id ? { ...row, isDefault } : others.includes(row.id) ? { ...row, isDefault: false } : row);
}

/** Whole rules that no single field breaks. */
export function settingsProblem(state: SettingsState, changes: Change[]): { text: string; section: SettingsSection } | null {
  if (changes.some(({ part }) => part === "methods") && !state.draft.methods!.some(({ enabled }) => enabled)) return { text: "Keep at least one payment method in use.", section: "payments" };
  return null;
}

/** What the server would refuse, by field. Checked first, because a save is several requests and must not stop halfway. */
export function wrongFields({ saved }: SettingsState, changes: Change[]): Record<string, string> {
  const schemas = { shop: shopSettingsFields(saved.shop?.[0].country ?? "FI"), places: fulfillmentLocationUpdate, sources: orderSourceUpdate };
  return Object.fromEntries(changes.flatMap(({ id, part, field, value }) => {
    if (part === "methods") return [];
    const result = schemas[part].safeParse({ [field]: value });
    return result.success ? [] : [[id, result.error.issues[0].message]];
  }));
}

export const isCoreSource = (source: Source) => source.key === CORE_ORDER_SOURCE_KEY;
export const countChanges = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;
