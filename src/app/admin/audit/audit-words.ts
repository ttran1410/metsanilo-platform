import { WEEKDAYS } from "@/domain/answer-hours";
import type { AuditChange, AuditListItem } from "@/domain/audit";
import type { CleanedKind, CleanupStart } from "@/domain/data-cleanup";
import { MESSAGES_KEPT_MONTHS } from "@/domain/inbox/inbox-values";
import { ARCHIVE_DAYS } from "@/domain/waiting-list-values";
import { CHAT_COUNTS_KEPT_MONTHS, CHAT_QUESTIONS_KEPT_DAYS } from "@/domain/customer-data-periods";
import { isPhoneCountry } from "@/domain/phone-number";
import { STOREFRONT_LOOK_KEYS, storefrontLook } from "@/domain/storefront-looks";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { dateKeyInTimezone, formatDecimal, formatStorefrontDate, localTimeInTimezone } from "@/lib/format";
import { PERMISSION_LABELS, permissionLabel, type Permission } from "@/lib/permissions";
import { countryName } from "../../phone-countries";
import { CHANNELS } from "../customers/[id]/customer-activity";
import { methodName } from "../orders/detail/payment-method-names";
import { clock, orderDay, orderLitres, orderMoment, orderMoney, ORDER_STATUS_OPTIONS } from "../orders/list/order-presentation";
import { shopTimezone, shopToday } from "../shared/shop-location";
import { SEASON_STATUS_LABELS } from "../seasons/season-model";

/** How the audit log says what an entry stored (#959). Older entries stored other shapes, so every value has a readable fallback. */

/** Names that taking the code's own name apart would not give. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  itemSubtotalCents: "Berries", catalogItemSubtotalCents: "Price in the catalog", deliveryFeeCents: "Delivery fee", finalTotalCents: "Total", totalCents: "Total", amountCents: "Amount", priceCents: "Price",
  volumeMl: "Litres", capacityMl: "Capacity", reservedMl: "Reserved", returnedMl: "Litres given back", targetVolumeMl: "Target",
  questionFi: "Question in Finnish", questionEn: "Question in English", answerFi: "Answer in Finnish", answerEn: "Answer in English", chatPromiseFi: "When we answer, in Finnish", chatPromiseEn: "When we answer, in English", chatAnswerDays: "Days when we answer", chatAnswerFrom: "We answer from", chatAnswerTo: "We answer until",
  nameFi: "Name in Finnish", nameEn: "Name in English", descriptionFi: "Finnish description", descriptionEn: "English description", labelFi: "Name in Finnish", labelEn: "Name in English",
  productNameEn: "Berry", packageLabelEn: "Package", fulfillmentDate: "Day", fulfillmentMethod: "Handover", businessDate: "Day", rescheduledDate: "New day",
  lookKey: "Look", themeKey: "Theme", contactChannel: "Contacted by", expiresAt: "Works until", readAt: "Read", mobile: "Phone", marketingConsentStatus: "Offers", wantsOffers: "Ticked the box for offers", isTest: "Test order", role: "Role", targetRole: "Role",
  fullyRefunded: "Paid back", availableFrom: "First day", availableThrough: "Last day", startDate: "First day", endDate: "Last day", active: "State", enabled: "State", isDefault: "Default", displayName: "Name", timezone: "Time zone", method: "Method", until: "Until",
};
const words = (name: string) => { const text = name.replace(/(Cents|Ml)$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll(/[_.]/g, " ").toLowerCase().trim(); return text.charAt(0).toUpperCase() + text.slice(1); };

export function fieldLabel(field: string, action = "") {
  if (field === "value") return action.includes("consent") ? "Offers" : action.includes("cutoff") ? "Same-day cutoff" : "Status";
  if (field === "ml") return action.startsWith("capacity.reserved") ? "Reserved" : "Capacity";
  if (field === "cents") return "Delivery fee";
  return FIELD_LABELS[field] ?? words(field);
}

const CODES: Readonly<Record<string, string>> = {
  PICKUP: "Pickup", DELIVERY: "Delivery", ADMIN: "Admin", MANAGER: "Manager", STAFF: "Staff", CONTENT_CREATOR: "Content creator",
  CONSENTED: "Yes", NOT_CONSENTED: "No", REVOKED: "Withdrawn", ALL: "All",
};

/** Text for any stored value. Codes become words, and anything else stays as it was written. */
export function valueText(field: string, value: unknown, action = ""): string {
  if (value === null || value === undefined || value === "") return "None";
  if (field === "fullyRefunded" && typeof value === "boolean") return value ? "In full" : "In part";
  if ((field === "active" || field === "enabled") && typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return /cents$/i.test(field) ? orderMoney(value) : /ml$/i.test(field) ? orderLitres(value) : String(value);
  if (Array.isArray(value)) return value.map((item) => valueText(field, item, action)).join(", ") || "None";
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  if (field === "permission" && Object.hasOwn(PERMISSION_LABELS, text)) return permissionLabel(text as Permission);
  if (field === "method") return methodName(text);
  if (field === "contactChannel" && Object.hasOwn(CHANNELS, text)) return CHANNELS[text];
  if (field === "country" && isPhoneCountry(text)) return countryName(text, "en");
  if (field === "lookKey") return STOREFRONT_LOOK_KEYS.filter((key) => key === text).map((key) => storefrontLook(key).name)[0] ?? text;
  if (field === "chatAnswerDays") return text === "1234567" ? "Every day" : [...text].map((day) => WEEKDAYS[Number(day) - 1] ?? day).join(", ");
  if (field === "themeKey") return STOREFRONT_LOOK_KEYS.flatMap((key) => storefrontLook(key).themes).find(({ key }) => key === text)?.name ?? text;
  if (field === "status" || field === "value") {
    if (action.includes("season") && Object.hasOwn(SEASON_STATUS_LABELS, text)) return SEASON_STATUS_LABELS[text as keyof typeof SEASON_STATUS_LABELS];
    if (action.startsWith("order.")) return ORDER_STATUS_OPTIONS.find((option) => option.value === text)?.label ?? words(text);
  }
  if (Object.hasOwn(CODES, text)) return CODES[text];
  if (isSupportedCalendarDate(text)) return formatStorefrontDate(text, "en");
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(text)) return orderMoment(text, { dated: true });
  return /^[A-Z]+(_[A-Z]+)*$/.test(text) && text.length > 3 && field !== "code" ? words(text) : text;
}

/** What the line of the list says for these actions. The panel has the rest, such as the number of packages. */
const LINE_FIELDS: Readonly<Record<string, readonly string[]>> = { "order.created": ["volumeMl", "source"], "capacity.reserved": ["volumeMl"], "berry_purchase.recorded": ["number", "totalCents"], "berry_purchase.paid": ["number", "totalCents"], "berry_purchase.cancelled": ["number", "totalCents"] };

/** Said elsewhere in the entry, or of no use to a reader. All of it is still under "Everything stored". */
const NOT_FACTS = new Set(["before", "after", "changedFields", "summary", "message", "reason", "moderationReason", "correlationId", "traceId", "requestId", "version", "createdAt", "updatedAt", "publicReference", "reference", "mechanism", "affectedCount", "selfService", "scope", "deltaMl", "active", "enabled", "acceptsOrders", "profilePrecedence", "impact", "capacityChanged", "sizeBytes"]);

/** What a cleanup deleted, stored as counts only (#1194). `why` says what made it too old. */
const CLEANED: Readonly<Record<CleanedKind, { one: string; many: string; label: string; why: string }>> = {
  requestCounts: { one: "request count", many: "request counts", label: "Request counts", why: "from earlier days" },
  waitingPlaces: { one: "place in line", many: "places in line", label: "Places in line", why: `${ARCHIVE_DAYS} days in the Archive, or their harvest ended` },
  inboxMessages: { one: "message", many: "messages", label: "Messages", why: `${MESSAGES_KEPT_MONTHS} months old` },
  chatCounts: { one: "chat count", many: "chat counts", label: "Chat counts", why: `older than ${CHAT_COUNTS_KEPT_MONTHS} months` },
  chatQuestions: { one: "chat question", many: "chat questions", label: "Chat questions", why: `${CHAT_QUESTIONS_KEPT_DAYS} days after first asked` },
};
const CLEANUP_STARTS: Readonly<Record<CleanupStart, string>> = { DASHBOARD: "Opening the dashboard", WAITING_LIST: "Opening the waiting list", INBOX: "Opening the inbox", SCRIPT: "The retention script", SEASON_COMPLETED: "Completing a harvest", HARVEST_DELETED: "Deleting a harvest" };

function cleanupWords(stored: Record<string, unknown>): AuditWords {
  const kinds = Object.entries(CLEANED).flatMap(([kind, said]) => { const number = stored[kind]; return typeof number === "number" ? [{ ...said, number, shown: formatDecimal(number, "fi") }] : []; });
  const start = Object.entries(CLEANUP_STARTS).find(([code]) => code === stored.startedBy)?.[1];
  return {
    changes: [],
    facts: [...(start ? [{ label: "Started by", text: start }] : []), ...kinds.map(({ label, shown, why }) => ({ label, text: `${shown}, ${why}` }))],
    reason: null,
    line: kinds.map(({ number, shown, one, many }) => `${shown} ${number === 1 ? one : many}`).join(", "),
  };
}

export type AuditFact = { label: string; text: string };
export type AuditWords = { changes: Array<{ label: string; before: string; after: string }>; facts: AuditFact[]; reason: string | null; /** One line for the list. */ line: string };

export function auditWords({ action, diff }: Pick<AuditListItem, "action" | "diff">): AuditWords {
  if (diff.hidden) return { changes: [], facts: [], reason: null, line: "Hidden" };
  const name = action.toLowerCase();
  const stored = diff.rawPayload ?? {};
  if (name === "data.cleaned_up") return cleanupWords(stored);
  // The day's own state is in the name of the action only.
  const day: AuditChange[] = name === "availability.closed" ? [{ field: "day", oldVal: "Open", newVal: "Closed" }] : name === "availability.reopened" ? [{ field: "day", oldVal: "Closed", newVal: "Open" }] : [];
  const readable = [...day, ...(diff.changes ?? [])].filter(({ field }) => !/(^id|Ids?)$/.test(field) && field !== "version" && field !== "updatedAt");
  const changes = readable.map(({ field, oldVal, newVal }) => ({ label: fieldLabel(field, name), before: valueText(field, oldVal, name), after: valueText(field, newVal, name) }));
  const inPairs = (key: string) => /^(from|to)([A-Z]|$)/.test(key) || /(Before|After|Old|New)$/.test(key);
  // The shop before the redesign had themes and no other look, so its entries name the theme alone.
  const facts = Object.entries(stored).filter(([key, value]) => !NOT_FACTS.has(key) && !(key === "lookKey" && value === "classic") && !/(^id|Ids?)$/.test(key) && !inPairs(key) && value !== null && value !== "" && (typeof value !== "object" || (Array.isArray(value) && value.every((item) => typeof item !== "object"))))
    .map(([key, value]) => ({ label: fieldLabel(key, name), text: valueText(key, value, name) }));
  const unkept = diff.changedFields?.filter((field) => !readable.some((change) => change.field === field)).map((field) => fieldLabel(field, name)) ?? [];
  if (unkept.length) facts.unshift({ label: "Changed", text: unkept.join(", ") });
  const given = diff.reason ? String(diff.reason) : null;
  // Some reasons are written by the code, such as "password_changed".
  const reason = given && /^[a-z]+(_[a-z]+)+$/.test(given) ? words(given) : given;
  const said = typeof stored.summary === "string" && !changes.length ? stored.summary : null;
  const [first, ...others] = changes;
  const step = first && `${first.before} to ${first.after}`;
  const line = first ? others.length ? `${first.label}: ${step}, and ${others.length} more` : step : said ?? ((Object.hasOwn(LINE_FIELDS, name) ? LINE_FIELDS[name].flatMap((field) => stored[field] ? { text: valueText(field, stored[field], name) } : []) : facts.slice(0, 2)).map(({ text }) => text).join(", ") || reason || "");
  return { changes, facts: said ? [{ label: "Note", text: said }, ...facts] : facts, reason, line };
}

/** "28 Dec, 11.31.08" by the shop's clock (#935). */
export function exactMoment(at: string) {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: shopTimezone(), hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(at));
  return `${orderDay(dateKeyInTimezone(shopTimezone(), at), { names: false })}, ${clock(clock(time))}`;
}

/** The clock alone, for a list that names the day above the rows. */
export const auditTime = (at: string) => clock(localTimeInTimezone(shopTimezone(), new Date(at)));
/** "Today" or "28 Dec", by the shop's day. */
export function auditDay(at: string) {
  const day = dateKeyInTimezone(shopTimezone(), at);
  return day === shopToday() ? "Today" : orderDay(day, { names: false });
}
