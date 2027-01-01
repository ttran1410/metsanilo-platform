// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

import { AuditLog } from "@/app/admin/audit/audit-log";
import { auditWords, exactMoment } from "@/app/admin/audit/audit-words";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { parseAuditDiff, type AuditListItem } from "@/domain/audit";

const entry = (id: string, action: string, details: Record<string, unknown> = {}, values: Partial<AuditListItem> = {}): AuditListItem => ({
  id, actorInfo: { name: "Maria Example", type: "STAFF" }, action, actionTitle: `Title of ${id}`, entityType: "order", entityId: "o1",
  targetInfo: { label: "R-D7EF5FC18", href: "/admin/orders/o1" }, createdAt: "2026-12-28T09:31:08.000Z", diff: parseAuditDiff(JSON.stringify(details)), ...values,
});
const price = entry("price", "order.pricing_updated", { fromItemSubtotalCents: 4000, toItemSubtotalCents: 3500, reason: "Own crate" });
const hidden = entry("hidden", "customer.updated", {}, { diff: { summary: "Details are hidden. They need the permission “See customers”.", hidden: true } });

let container: HTMLDivElement;
let root: Root;
let entries: AuditListItem[];
let elsewhere: AuditListItem[];
let phone: boolean;
let exportWorks: boolean;
let asked: string[];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00.000Z") });
  phone = false;
  exportWorks = true;
  asked = [];
  entries = [price];
  elsewhere = [];
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("test:address")); });
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    asked.push(String(input));
    if (pathname.endsWith("/export")) return exportWorks ? new Response("csv", { headers: { "content-disposition": 'attachment; filename="audit.csv"' } }) : Response.json({ code: "INTERNAL_ERROR", message: "SQL", correlationId: "audit-7f3a" }, { status: 500 });
    const items = searchParams.get("limit") === "1" ? elsewhere : entries;
    return Response.json({ data: { items, total: items.length, actors: [{ value: "maria", label: "Maria Example" }] } });
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function show(address = "", { canExport = true, orders = true } = {}) {
  window.history.replaceState(null, "", `/admin/audit${address}`);
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(AuditLog, { canExport, moduleAccess: { orders } }), createElement(AdminToastRegion))));
  await settle();
}
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
const click = async (element: HTMLElement | undefined) => { await act(async () => element!.click()); await settle(); };
const preview = () => container.querySelector<HTMLElement>("aside");
const lastQuery = () => Object.fromEntries(new URL(asked.at(-1)!, "http://localhost").searchParams);

describe("the time of an event is the shop's (#935)", () => {
  it.each([
    ["winter", "2026-12-28T09:31:08.000Z", "28 Dec, 11.31.08"],
    ["summer", "2026-07-01T09:31:08.000Z", "1 Jul, 12.31.08"],
    ["just after midnight in Finland", "2026-12-27T22:05:09.000Z", "28 Dec, 00.05.09"],
    ["another year", "2025-12-31T21:59:59.000Z", "31 Dec 2025, 23.59.59"],
  ])("%s", (_, at, shown) => expect(exactMoment(at)).toBe(shown));
});

describe("what an entry says (#959)", () => {
  const line = (action: string, details: Record<string, unknown>) => auditWords({ action, diff: parseAuditDiff(JSON.stringify(details)) }).line.replaceAll("\u00a0", " ");
  it.each([
    ["order.pricing_updated", { fromItemSubtotalCents: 4000, toItemSubtotalCents: 3500 }, "40 € to 35 €"],
    ["order.status_changed", { from: "NEW", to: "OUT_FOR_DELIVERY" }, "New to On its way"],
    ["order.status_changed", { from: "NEW", to: "constructor" }, "New to Constructor"],
    ["capacity.updated", { fromMl: 180_000, toMl: 200_000 }, "180 L to 200 L"],
    ["order.payment_recorded", { amountCents: 4800, method: "MOBILEPAY" }, "48 €, MobilePay"],
    ["order.created", { reference: "R-1", status: "NEW", quantity: 1, volumeMl: 5000, source: "PHONE" }, "5 L, Phone"],
    ["availability.closed", { reason: "Rain" }, "Open to Closed"],
    ["theme.draft_saved", { version: 3, lookKey: "classic", themeKey: "nordic-ink" }, "Nordic ink"],
    ["theme.published", { before: { lookKey: "classic", themeKey: "nordic-ink" }, after: { lookKey: "gone-look", themeKey: "metsa" } }, "Look: The shop before the redesign to gone-look, and 1 more"],
    ["theme.published", { before: { themeKey: "nordic-ink" }, after: { themeKey: "gone-theme" } }, "Nordic ink to gone-theme"],
    ["product.updated", { changedFields: ["descriptionFi"] }, "Finnish description"],
    ["product.updated", { changedFields: ["nameFi"] }, "Name in Finnish"],
    ["order_source.updated", { changedFields: ["labelEn"] }, "Name in English"],
    ["season.updated", { before: { endDate: "2027-01-15", nameEn: "A" }, after: { endDate: "2027-01-31", nameEn: "B" } }, "Last day: 15 Jan 2027 to 31 Jan 2027, and 1 more"],
    ["shop.settings_updated", { before: { country: "FI" }, after: { country: "SE" } }, "Finland to Sweden"],
    ["shop.settings_updated", { before: { timezone: "Europe/Helsinki", usualCity: "Pori" }, after: { timezone: "Europe/Stockholm", usualCity: "" } }, "Time zone: Europe/Helsinki to Europe/Stockholm, and 1 more"],
    ["order.note_added", {}, ""],
    ["order.refund_recorded", { amountCents: 500, reason: "Bad box", fullyRefunded: false }, "5 €, In part"],
    ["order.refund_recorded", { amountCents: 3500, reason: "Bad box", fullyRefunded: true }, "35 €, In full"],
    ["user.sessions_revoked", { reason: "password_changed", selfService: true }, "Password changed"],
    ["payment_method.enabled", { method: "MOBILEPAY", enabled: true, before: { enabled: false }, after: { enabled: true } }, "Off to On"],
    ["payment_method.disabled", { method: "MOBILEPAY", enabled: false, before: { enabled: true }, after: { enabled: false } }, "On to Off"],
    ["product.archived", { before: { active: true }, after: { active: false } }, "On to Off"],
    ["capacity.reserved", { orderId: "o1", quantity: 1, volumeMl: 5000 }, "5 L"],
    ["data.cleaned_up", { startedBy: "DASHBOARD", requestCounts: 1 }, "1 request count"],
    ["data.cleaned_up", { startedBy: "SCRIPT", requestCounts: 1370 }, "1 370 request counts"],
  ])("%s %j", (action, details, expected) => expect(line(action, details)).toBe(expected));

  it("calls on and off the state, and keeps the number of packages in the panel", () => {
    const words = (action: string, details: Record<string, unknown>) => auditWords({ action, diff: parseAuditDiff(JSON.stringify(details)) });
    for (const field of ["enabled", "active"]) expect(words("settings.changed", { before: { [field]: false }, after: { [field]: true } }).changes).toEqual([{ label: "State", before: "Off", after: "On" }]);
    expect(words("capacity.reserved", { quantity: 1, volumeMl: 5000 }).facts.map(({ label }) => label)).toEqual(["Quantity", "Litres"]);
  });

  it("names the days when staff answer (#1438)", () => {
    const words = auditWords({ action: "shop.settings_updated", diff: parseAuditDiff(JSON.stringify({ before: { chatAnswerDays: "1234567", chatAnswerTo: "20:00" }, after: { chatAnswerDays: "126", chatAnswerTo: "17:00" } })) });
    expect(words.changes).toEqual([{ label: "Days when we answer", before: "Every day", after: "Monday, Tuesday, Saturday" }, { label: "We answer until", before: "20:00", after: "17:00" }]);
  });

  it("says what started a cleanup, and how much it deleted and why (#1194)", () => {
    const words = auditWords({ action: "data.cleaned_up", diff: parseAuditDiff(JSON.stringify({ startedBy: "DASHBOARD", requestCounts: 37 })) });
    expect(words).toMatchObject({ changes: [], reason: null, facts: [{ label: "Started by", text: "Opening the dashboard" }, { label: "Request counts", text: "37, from earlier days" }] });
  });

  it("never shows bare record IDs as facts or changes", () => {
    const words = auditWords({ action: "order.updated", diff: parseAuditDiff(JSON.stringify({ before: { packageId: "p1", quantity: 1 }, after: { packageId: "p2", quantity: 2 }, customerId: "c1" })) });
    expect(words.changes).toEqual([{ label: "Quantity", before: "1", after: "2" }]);
    expect(words.facts).toEqual([]);
  });
});

describe("the list", () => {
  it("starts with the last seven days and shows who, what, which record and the change", async () => {
    await show();
    expect(lastQuery()).toEqual({ dateRange: "7d", page: "1", limit: "25" });
    expect([...container.querySelectorAll("tbody td")].map((cell) => shownText(cell)!.replaceAll("\u00a0", " "))).toEqual([expect.stringContaining("11.31"), "Maria Example", "Title of price", "R-D7EF5FC18", "40 € to 35 €"]);
  });

  it("asks the server for the view, period, person, area and text of the address", async () => {
    await show("?view=money&dateRange=30d&actor=maria&category=ORDERS&q=crate");
    expect(lastQuery()).toEqual({ q: "crate", view: "money", dateRange: "30d", actor: "maria", category: "ORDERS", page: "1", limit: "25" });
  });

  it("offers a longer period when nothing is found, until there is none", async () => {
    entries = [];
    await show("?actor=maria");
    expect(container.textContent).toContain("Nothing by Maria Example in the last 7 days.");
    await click(button("Last 30 days"));
    expect(lastQuery()).toMatchObject({ dateRange: "30d", actor: "maria" });
    await click(button("All time"));
    expect(lastQuery()).toMatchObject({ dateRange: "all", actor: "maria" });
    expect(container.textContent).toContain("Nothing by Maria Example at any time.");
    expect(button("Clear filters")).toBeDefined();
  });

  it("puts the day above the rows of a phone", async () => {
    phone = true;
    entries = [price, entry("same", "order.note_added"), entry("older", "order.note_added", {}, { createdAt: "2026-12-27T21:59:00.000Z" })];
    await show();
    expect([...container.querySelectorAll(".ui-list-rows h2")].map((day) => day.textContent)).toEqual(["Today", "27 Dec"]);
    expect([...container.querySelectorAll("li")].map((row) => row.querySelectorAll("h2").length)).toEqual([1, 0, 1]);
  });
});

describe("one event", () => {
  it("shows the person, the exact time, the reason and before and after", async () => {
    await show("?open=price");
    const text = preview()!.textContent!.replaceAll("\u00a0", " ");
    for (const part of ["Maria Example", "28 Dec, 11.31.08", "R-D7EF5FC18", "Own crate"]) expect(text).toContain(part);
    expect([...preview()!.querySelectorAll("tbody tr > *")].map((cell) => cell.textContent!.replaceAll("\u00a0", " "))).toEqual(["Berries", "40 €", "35 €"]);
  });

  it.each([true, false])("links to the record only for a person who may open it (%s)", async (orders) => {
    await show("?open=price", { orders });
    expect(Boolean(container.querySelector('a[href="/admin/orders/o1"]'))).toBe(orders);
  });

  it("does not link to a record that is gone", async () => {
    entries = [entry("gone", "order.permanently_deleted", {}, { targetInfo: { label: "R-1" } })];
    await show("?open=gone");
    expect(preview()!.querySelector("a")).toBeNull();
  });

  // #1051: hidden details must not read as "nothing changed".
  it("says that details are hidden, and offers nothing stored", async () => {
    entries = [hidden];
    await show("?open=hidden");
    expect(container.querySelector("tbody")!.textContent).toContain("Hidden");
    expect(preview()!.textContent).toContain("They need the permission “See customers”.");
    expect(preview()!.querySelector("details")).toBeNull();
  });

  it("opens from a link although this page and period leave it out", async () => {
    elsewhere = [entry("old", "order.note_added", {}, { createdAt: "2026-01-05T10:00:00.000Z" })];
    await show("?open=old");
    expect(lastQuery()).toEqual({ q: "old", dateRange: "all", limit: "1" });
    expect(preview()!.textContent).toContain("5 Jan, 12.00.00");
  });

  it("does not show another event that only mentions the ID", async () => {
    elsewhere = [price];
    await show("?open=pri");
    expect(preview()!.textContent).toContain("This event does not exist");
  });
});

describe("the export", () => {
  beforeEach(() => { Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} }); vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}); });

  it("downloads what the list shows and says how much", async () => {
    await show("?view=money&actor=maria");
    await click(button("Export"));
    expect(asked.at(-1)).toMatch(/^\/api\/admin\/audit\/export\?/);
    expect(lastQuery()).toEqual({ view: "money", dateRange: "7d", actor: "maria", format: "csv" });
    expect(container.textContent).toContain("1 event downloaded");
  });

  it("says when the file did not come", async () => {
    exportWorks = false;
    await show();
    await click(button("Export"));
    expect(container.textContent).toContain("The file was not downloaded.");
    expect(container.querySelector("[role=alert] details")?.textContent).toContain("Support ID audit-7f3a");
    expect(container.textContent).not.toContain("SQL");
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it("is hidden from a person who may not export", async () => {
    await show("", { canExport: false });
    expect(button("Export")).toBeUndefined();
  });
});
