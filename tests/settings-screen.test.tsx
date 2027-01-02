// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { replace, refresh } = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); window.addEventListener("popstate", notify); return () => { listeners.delete(notify); window.removeEventListener("popstate", notify); }; };
  return { useRouter: () => ({ push: vi.fn(), replace, refresh }), useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/settings" };
});

import { SettingsWorkspace, type SettingsPermissions } from "@/app/admin/settings/settings-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import { shownText } from "./shown-text";

type Row = Record<string, unknown>;
const everything: SettingsPermissions = { canManageSettings: true, canReadFulfillment: true, canManageFulfillment: true, canReadSources: true, canManageSources: true, canReadMedia: true, canManageMedia: true, canManageTheme: true, canReadCustomers: true, canReadPickers: true, canManagePickers: true, canReadProducts: true, canReadInbox: true };
const nothing = Object.fromEntries(Object.keys(everything).map((name) => [name, false])) as SettingsPermissions;

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
let shop: Row;
let lists: Record<string, Row[]>;
let prices: Row[];
let levels: Row;
let writes: Array<{ method: string; path: string; body: Row }>;
let reads: string[];
/** Answers instead of the server, by "METHOD path". Used once, `"lost"` saves and then drops the answer. */
let instead: Record<string, Response | "lost" | "offline">;
let clock: number;

const PATHS: Record<string, { list: string; key: string }> = { "payment-methods": { list: "methods", key: "method" }, "fulfillment-locations": { list: "places", key: "id" }, "order-sources": { list: "sources", key: "id" } };
const stamp = () => new Date(Date.UTC(2099, 0, 1) + ++clock).toISOString();
const stale = (changedFields: string[], updatedBy: string | null = "Maija") => Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields, updatedBy, updatedAt: "2026-12-01T10:05:00.000Z" } }, { status: 409 });

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  const [, name, id] = /^\/api\/admin\/([\w-]+)\/?(.*)$/.exec(url.pathname)!;
  const method = init?.method ?? "GET";
  const planned = instead[`${method} ${name}`];
  if (planned) delete instead[`${method} ${name}`];
  if (planned === "offline") throw new TypeError("Failed to fetch");
  if (planned instanceof Response) return planned;
  if (name === "picker-prices") return pickerPrices(method, id, init);
  if (method === "GET") {
    reads.push(name);
    return Response.json({ data: name === "shop-settings" ? shop : name === "customers" ? levelCounts(url.searchParams) : name === "media" ? [] : lists[PATHS[name].list] });
  }
  const body = init?.body instanceof FormData ? {} : JSON.parse(String(init?.body ?? "{}")) as Row;
  writes.push({ method, path: id ? `${name}/${id}` : name, body });
  const { expected, expectedUpdatedAt, ...values } = body;
  let answer: Row;
  if (name === "shop-settings") {
    if (Object.entries(expected as Row).some(([field, value]) => JSON.stringify(shop[field]) !== JSON.stringify(value))) return stale(Object.keys(expected as Row));
    answer = Object.assign(shop, values);
  } else {
    const { list, key } = PATHS[name];
    if (method === "DELETE") { lists[list] = lists[list].filter((row) => row[key] !== id); return Response.json({ data: {} }); }
    if (method === "POST") { answer = { id: `new-${++clock}`, active: true, isDefault: false, ...values, updatedAt: stamp() }; lists[list].push(answer); }
    else {
      const row = lists[list].find((other) => other[key] === id)!;
      if (expectedUpdatedAt !== row.updatedAt) return stale([]);
      answer = Object.assign(row, values, { updatedAt: stamp() });
    }
    if (values.isDefault) for (const other of lists[list]) if (other !== answer && other.type === answer.type && other.isDefault) Object.assign(other, { isDefault: false, updatedAt: stamp() });
  }
  if (planned === "lost") throw new TypeError("Failed to fetch");
  return Response.json({ data: { ...answer } });
}

/** Usual prices by version, the texts by what was loaded, as the server checks them (#1188). */
function pickerPrices(method: string, id: string, init?: RequestInit) {
  if (method === "GET") { reads.push(id ? `picker-prices/${id}` : "picker-prices"); return Response.json({ data: id === "levels" ? levels : prices }); }
  const body = JSON.parse(String(init?.body)) as Row;
  writes.push({ method, path: `picker-prices/${id}`, body });
  if (id === "levels") {
    const { expected, ...values } = body;
    const changed = Object.entries(expected as Row).filter(([field, value]) => levels[field] !== value).map(([field]) => field);
    if (changed.length > 0) return stale(changed);
    return Response.json({ data: Object.assign(levels, values) });
  }
  const row = prices.find((other) => other.productId === id)!;
  if (body.expectedVersion !== row.version) return stale(["cleanCents"]);
  return Response.json({ data: { ...Object.assign(row, { cleanCents: body.cleanCents, needsCleaningCents: body.needsCleaningCents, version: Number(row.version) + 1, updatedAt: stamp() }) } });
}

/** A regular customer becomes a VIP when four orders are enough. */
const levelCounts = (rule: URLSearchParams) => Number(rule.get("vipMinOrders")) <= 4 ? { vip: 3, regular: 4, others: 9 } : { vip: 2, regular: 5, others: 9 };
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
async function open(section = "", permissions = everything) {
  window.history.replaceState(null, "", `/admin/settings${section && `?section=${section}`}`);
  await act(async () => root.render(createElement("div", null,
    createElement("a", { href: "/admin/orders" }, "Orders"), createElement("span", { id: "ui-header-back" }), createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }),
    createElement(SettingsWorkspace, { permissions, timeZones: { FI: ["Europe/Helsinki"], SE: ["Europe/Stockholm"], PT: ["Europe/Lisbon", "Atlantic/Azores"] }, towns: ["Pomarkku", "Pori", "Porvoo", "Äänekoski", "Porrasa"] }), createElement(AdminToastRegion))));
  await settle();
}
const text = (selector?: string) => { const element = selector ? document.querySelector(selector) : container; return element ? shownText(element)!.replace(/ /g, " ") : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a")].findLast((item) => (item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
/** The field or box with this label, in the named block when there are several. */
function field(label: string, block?: string) {
  const within = block ? document.querySelector(`section[aria-label="${block}"]`)! : document;
  const found = [...within.querySelectorAll("label")].findLast((item) => shownText(item)!.replace(/optional$/, "") === label);
  expect(found, label).toBeDefined();
  return (found!.htmlFor ? document.getElementById(found!.htmlFor) : found!.querySelector("input")) as HTMLInputElement;
}
async function type(label: string, value: string, block?: string) {
  const input = field(label, block);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
/** The shop's country, as the button shows it. */
const country = () => field("Country").textContent;
const COUNTRY = { FI: "Finland", SE: "Sweden", NO: "Norway", PT: "Portugal" };
async function choose(code: keyof typeof COUNTRY) {
  await act(async () => field("Country").click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('section[aria-label="Location"] [role="option"]')].find((option) => option.textContent!.startsWith(COUNTRY[code]))!.click());
}
const check = (label: string, block?: string) => act(async () => field(label, block).click());
const section = () => new URLSearchParams(window.location.search).get("section");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-12-20T10:00:00Z") });
  phone = false; clock = 0; writes = []; reads = []; instead = {};
  replace.mockReset();
  refresh.mockReset();
  shop = { nameFi: "Metsänilo", nameEn: "Metsanilo", businessName: "", businessId: "", phone: "", email: "", hours: "9–17", country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki", howItWorksVisible: true, aboutUsVisible: true, reviewsVisible: true, pickersVisible: false, waitingListVisible: false, orderPageVisible: false, visitCountingEnabled: false, chatEnabled: false, chatStaffEnabled: false, chatOrdersEnabled: false, chatPromiseFi: "Vastaamme yleensä saman päivän aikana.", chatPromiseEn: "We usually answer the same day.", answerHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" }, active: true, sameDayCutoffEnabled: false, sameDayCutoffTime: "15:00", refundWindowDays: 0, customerLevels: { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50_000, regularMinOrders: 3 } };
  lists = {
    methods: ["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"].map((method) => ({ method, enabled: method === "CASH", instructionsFi: null, instructionsEn: null, updatedAt: "default" })),
    places: [["market", "Market", "PICKUP", true], ["station", "Station", "PICKUP", false], ["farm", "Farm", "DELIVERY_ORIGIN", true]].map(([id, nameEn, kind, isDefault]) => ({ id, type: kind, nameFi: "Paikka", nameEn, address: "Tie 1, Pori", instructionsFi: "", instructionsEn: "", active: true, isDefault, updatedAt: "loaded" })),
    sources: [["web", "WEBSITE", "Website"], ["phone", "PHONE", "Phone"]].map(([id, key, labelEn], sortOrder) => ({ id, key, labelFi: labelEn, labelEn, active: true, sortOrder, updatedAt: "loaded" })),
  };
  prices = [["blue", "Blueberry", "blue", 250, 200], ["lingon", "Lingonberry", "red", null, null]].map(([productId, nameEn, color, cleanCents, needsCleaningCents]) => ({ productId, nameFi: nameEn, nameEn, color, cleanCents, needsCleaningCents, version: cleanCents ? 1 : 0, updatedAt: cleanCents ? "loaded" : null }));
  levels = { cleanFi: "Kypsiä ja ehjiä, ei juuri lehtiä.", cleanEn: "Ripe and whole, almost no leaves.", needsCleaningFi: "Hyviä marjoja, mukana lehtiä tai raakoja marjoja.", needsCleaningEn: "Good berries, with some leaves or unripe ones." };
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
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

describe("one save button", () => {
  it("counts the changes of all sections and saves only those, each with what was loaded", async () => {
    await open();
    expect(text(".ui-settings-save")).toBe("All changes savedSave changes");
    expect(control("Save changes")!.getAttribute("aria-disabled")).toBe("true");

    await type("Hours", "9–18");
    await press("Payment methods");
    await type("English note to customers", "Coins only", "Cash");
    await press("Order sources");
    await type("Name in Finnish", "Puhelin", "Phone");
    expect(text(".ui-settings-save")).toContain("3 changes not saved");
    expect(writes).toHaveLength(0);
    await press("Save changes");

    expect(writes).toEqual([
      { method: "PUT", path: "shop-settings", body: { hours: "9–18", expected: { hours: "9–17" } } },
      { method: "PUT", path: "payment-methods/CASH", body: { enabled: true, instructionsEn: "Coins only", expectedUpdatedAt: "default" } },
      { method: "PATCH", path: "order-sources/phone", body: { labelFi: "Puhelin", expectedUpdatedAt: "loaded" } },
    ]);
    expect(text(".ui-toast")).toBe("3 changes saved");
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("takes a change back when the old value is typed again, and with Discard", async () => {
    await open();
    await type("Hours", "9–18");
    await type("Hours", "9–17");
    expect(text(".ui-settings-save")).toContain("All changes saved");
    await check("The web shop takes orders");
    await press("Discard");
    expect(field("The web shop takes orders").checked).toBe(true);
    expect(document.activeElement).toBe(control("Save changes"));
    expect(writes).toHaveLength(0);
  });

  it("saves twice in a row with the new version of the record", async () => {
    await open("channels");
    await type("Name in Finnish", "Puhelin", "Phone");
    await press("Save changes");
    await type("Name in Finnish", "Puhelu", "Phone");
    await press("Save changes");
    expect(lists.sources[1].labelFi).toBe("Puhelu");
    expect(text(".ui-toast")).toBe("Phone: Name in Finnish saved");
  });

  it("names a saved tick by its row (#1518)", async () => {
    await open("payments");
    await check("In use", "MobilePay");
    await press("Save changes");
    expect(text(".ui-toast")).toBe("MobilePay saved");
  });

  it("leads to the bot's answers also while the chat is off, for somebody who may read the inbox (#1206)", async () => {
    const link = () => container.querySelector('a[href="/admin/inbox/bot-answers"]');
    await open("chat");
    expect(link()?.textContent).toBe("Open bot answers");
    await open("chat", { ...everything, canReadInbox: false });
    expect(link()).toBeNull();
  });

  it("turns the website chat on with the rest of the shop's settings (#1199)", async () => {
    await open("chat");
    expect(field("Show the chat on the website").checked).toBe(false);
    expect(text()).not.toContain("Customers can reserve in the chat");
    await check("Show the chat on the website");
    await press("Save changes");
    expect(writes).toEqual([{ method: "PUT", path: "shop-settings", body: { chatEnabled: true, expected: { chatEnabled: false } } }]);
    expect(text(".ui-toast")).toBe("Chat on the website saved");
    // Messages to staff have a box of their own, only while the chat is shown (#1205). With its tick comes when they are
    // answered, so both are saved together (#1206).
    expect(field("Customers can write to staff").checked).toBe(false);
    expect(text()).not.toContain("When we answer");
    await check("Customers can write to staff");
    expect(text()).toContain("When we answer");
    await type("English", "");
    await press("Save changes");
    expect(writes).toHaveLength(1);
    expect(text()).toContain("Write when you answer, in both languages.");
    await type("English", "We answer in two days.");
    await press("Save changes");
    expect(writes.at(-1)).toEqual({ method: "PUT", path: "shop-settings", body: {
      chatStaffEnabled: true, chatPromiseEn: "We answer in two days.", expected: { chatStaffEnabled: false, chatPromiseEn: "We usually answer the same day." },
    } });
    // The hours are one setting, so they are saved together (#1438).
    await check("Sunday");
    await check("Saturday");
    await type("To", "07:00");
    await press("Save changes");
    expect(writes).toHaveLength(2);
    expect(text()).toContain("Choose a later time than the first one.");
    await type("To", "17:00");
    await press("Save changes");
    expect(writes.at(-1)!.body).toEqual({ answerHours: { days: [1, 2, 3, 4, 5], from: "08:00", to: "17:00" }, expected: { answerHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" } } });
    expect(text(".ui-toast")).toBe("Hours when we answer saved");
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await check(day);
    await press("Save changes");
    expect(text()).toContain("Choose at least one day.");
    await press("Discard");
    // Reservations have their own box too (#1210).
    await check("Customers can reserve in the chat");
    await press("Save changes");
    expect(writes.at(-1)!.body).toEqual({ chatOrdersEnabled: true, expected: { chatOrdersEnabled: false } });
    expect(text(".ui-toast")).toBe("Reservations in the chat saved");
  });
});

describe("a value that is wrong", () => {
  it("saves nothing, opens the section of the field and says how to write it", async () => {
    await open();
    await type("Business ID", "12345-6");
    await press("Order sources");
    await type("Name in Finnish", "Puhelin", "Phone");
    await press("Save changes");

    expect(writes).toHaveLength(0);
    expect(text(".ui-settings-banner")).toBe("Not saved. Fix 1 field: Business ID.");
    expect(section()).toBe("identity");
    expect(field("Business ID").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("Business ID"));
    expect(text(".ui-field-error")).toBe("Use seven digits, a dash and one digit: 1234567-1.");
    await type("Business ID", "0112038-9");
    expect(document.querySelector(".ui-field-error")).toBeNull();
    await press("Save changes");
    expect(shop.businessId).toBe("0112038-9");
  });

  it("shows what only the server knows at the field, and keeps the rest saved", async () => {
    instead["PATCH order-sources"] = Response.json({ code: "CONFLICT", message: "Taken", fieldErrors: { key: "This code is already in use." } }, { status: 409 });
    await open("channels");
    await type("Code", "WEBSITE", "Phone");
    await press("Shop details");
    await type("Hours", "9–18");
    await press("Save changes");

    expect(shop.hours).toBe("9–18");
    expect(text(".ui-settings-banner")).toBe("Saved 1 of 2 changes. Fix 1 field: Phone: code.");
    expect(section()).toBe("channels");
    expect(text(".ui-field-error")).toBe("This code is already in use.");
    expect(text(".ui-settings-save")).toContain("1 change not saved");
  });

  it("needs one payment method, and turns the new one on before the old one goes off", async () => {
    await open("payments");
    await check("In use", "Cash");
    await press("Save changes");
    expect(writes).toHaveLength(0);
    expect(text(".ui-settings-banner")).toContain("Keep at least one payment method in use.");

    await check("In use", "Card");
    await press("Save changes");
    expect(writes.map(({ path, body }) => [path, body.enabled])).toEqual([["payment-methods/CARD", true], ["payment-methods/CASH", false]]);
  });

  it("shows what customers read from the boxes as they are ticked, before anything is saved (#1198)", async () => {
    const reads = () => text('section[aria-label="What customers read"] .ui-settings-fields');
    await open("payments");
    expect(reads()).toBe("Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, kun noudat marjat tai kun tuomme ne sinulle.You don’t need to pay anything in advance. You can pay in cash when you collect your berries or when we deliver them.");

    await check("In use", "Other");
    await check("In use", "MobilePay");
    expect(reads()).toContain("You can pay in cash or with MobilePay when");
    expect(reads()).toContain("Voit maksaa käteisellä tai MobilePaylla, kun");
    expect(writes).toHaveLength(0);
  });
});

describe("somebody else changed it", () => {
  it("names the fields, the person and the time, then shows their value and keeps the other changes", async () => {
    await open();
    await type("Hours", "9–18");
    await type("Phone", "040 123 4567");
    shop.hours = "10–16";
    instead["PUT shop-settings"] = stale(["hours"]);
    await press("Save changes");

    expect(text(".ui-settings-banner")).toContain("Not saved. Maija changed Opening hours (1 Dec, 12.05).");
    expect(field("Hours").value).toBe("9–18");
    await press("Load the latest version");
    expect(field("Hours").value).toBe("10–16");
    expect(field("Phone").value).toBe("040 123 4567");
    expect(document.querySelector(".ui-settings-banner")).toBeNull();
    await press("Save changes");
    expect(shop).toMatchObject({ hours: "10–16", phone: "+358401234567" });
  });

  it("does not say who when the server does not know, and gives way for the whole record", async () => {
    await open("fulfillment");
    await type("Address", "Tie 2, Pori", "Market");
    Object.assign(lists.places[0], { address: "Tie 9, Pori", updatedAt: "newer" });
    await press("Save changes");
    expect(text(".ui-settings-banner")).toContain("changed the same settings");
    await press("Load the latest version");
    expect(field("Address", "Market").value).toBe("Tie 9, Pori");
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });
});

describe("finding the country and the city (#1229)", () => {
  const within = (selector: string) => [...document.querySelectorAll<HTMLElement>(`section[aria-label="Location"] ${selector}`)];
  const options = () => within('[role="option"]').map((option) => option.textContent);
  const status = () => within('[role="status"].sr-only').map((item) => item.textContent).join("");
  /** Whether the key was left to the browser, which saves the form with Enter. */
  const key = async (name: string, at: HTMLElement) => {
    let left = true;
    await act(async () => { left = at.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
    return left;
  };
  const marked = () => { const id = field("Usual city").getAttribute("aria-activedescendant"); return id && document.getElementById(id)!.textContent; };

  it("shows the flag, marks the country that is chosen, and changes nothing with Enter alone", async () => {
    Object.assign(shop, { country: "PT", usualCity: "", timezone: "Europe/Lisbon" });
    await open();
    expect(field("Country").querySelector("img")!.getAttribute("src")).toBe("/flags/PT.svg");
    expect(field("Country").getAttribute("aria-label")).toBe("Country: Portugal");
    await act(async () => field("Country").click());
    const find = document.activeElement as HTMLElement;
    expect(find.getAttribute("aria-label")).toBe("Find a country");
    expect(document.getElementById(find.getAttribute("aria-activedescendant")!)!.textContent).toBe("Portugal+351");
    await key("Enter", find);
    expect([country(), document.activeElement, options()]).toEqual(["Portugal", field("Country"), []]);
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("keeps a city and a time zone that are not saved yet when the chosen country is chosen again", async () => {
    await open();
    await type("Usual city", "Rauma");
    await act(async () => field("Country").click());
    await key("Enter", document.activeElement as HTMLElement);
    expect([country(), field("Usual city").value]).toEqual(["Finland", "Rauma"]);
    await choose("FI");
    expect(field("Usual city").value).toBe("Rauma");

    await choose("PT");
    await type("Usual city", "Horta");
    await type("Time zone", "Atlantic/Azores");
    await act(async () => field("Country").click());
    const find = document.activeElement as HTMLElement;
    expect(document.getElementById(find.getAttribute("aria-activedescendant")!)!.textContent).toBe("Portugal+351");
    await key("Enter", find);
    expect([country(), field("Usual city").value, field("Time zone").value]).toEqual(["Portugal", "Horta", "Atlantic/Azores"]);
  });

  it("keeps the focus while the mouse is pressed, so that the click still finds the list", async () => {
    await open();
    const pressed = async (at: HTMLElement) => {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      await act(async () => { at.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    await type("Usual city", "por");
    expect(await pressed(within('[role="option"]')[0])).toBe(true);
    expect(await pressed(field("Country"))).toBe(false);
    await act(async () => field("Country").click());
    expect(await pressed(field("Country"))).toBe(true);
  });

  it("suggests the towns that start with the text, and fills in the one that is chosen", async () => {
    await open();
    await type("Usual city", "po");
    expect([options(), status()]).toEqual([["Pomarkku", "Pori", "Porvoo", "Porrasa"], "4 towns"]);
    await act(async () => within('[role="option"]')[2].click());
    expect([field("Usual city").value, options(), status()]).toEqual(["Porvoo", [], ""]);
    await type("Usual city", "aane");
    expect(options()).toEqual(["Äänekoski"]);
    await type("Usual city", "Äänekoski");
    expect([options(), status()]).toEqual([[], ""]);
  });

  it("chooses with the arrow keys and Enter, and goes back to the text past either end", async () => {
    await open();
    await type("Usual city", "por");
    const input = field("Usual city");
    expect(marked()).toBeNull();
    await key("ArrowUp", input);
    expect(marked()).toBe("Porrasa");
    await key("ArrowDown", input);
    expect(marked()).toBeNull();
    await key("ArrowDown", input);
    expect(marked()).toBe("Pori");
    expect(await key("Enter", input)).toBe(false);
    expect([field("Usual city").value, options()]).toEqual(["Pori", []]);
  });

  it("saves a name that is in no list, as it was typed", async () => {
    await open();
    await type("Usual city", "Marjakylä");
    expect([options(), status()]).toEqual([[], "Not in the list of towns. You can still use it."]);
    expect(await key("Enter", field("Usual city"))).toBe(true);
    expect(status()).toBe("");
    await press("Save changes");
    expect(writes).toEqual([{ method: "PUT", path: "shop-settings", body: { usualCity: "Marjakylä", expected: { usualCity: "Pori" } } }]);
  });

  it("closes the towns with Escape and when the field is left, and keeps the text", async () => {
    await open();
    await type("Usual city", "po");
    await key("Escape", field("Usual city"));
    expect([field("Usual city").value, options()]).toEqual(["po", []]);
    await type("Usual city", "por");
    await act(async () => { field("Usual city").focus(); field("Usual city").blur(); });
    expect([field("Usual city").value, options()]).toEqual(["por", []]);
  });

  it("suggests nothing for a shop in another country", async () => {
    await open();
    await choose("SE");
    await type("Usual city", "Po");
    expect([options(), status(), field("Usual city").getAttribute("role")]).toEqual([[], "", null]);
  });
});

describe("where the shop is (#1157)", () => {
  const note = () => text('section[aria-label="Location"] .ui-note');
  const hint = (label: string) => text(`#${CSS.escape(field(label, "Location").getAttribute("aria-describedby")!.split(" ").at(-1)!)}`);
  const options = (label: string) => [...field(label, "Location").querySelectorAll("option")].map((item) => item.textContent);

  it("moves to a time zone of the new country without a city, says what follows, and hands it to the open page", async () => {
    await open();
    expect([country(), field("Usual city").value, field("Time zone").value, hint("Country"), note()]).toEqual(["Finland", "Pori", "Europe/Helsinki", "Phone numbers start with +358.", ""]);
    expect(hint("Time zone")).toMatch(/^The time there now: \w{3} \d+ \w{3,4}, \d\d\.\d\d$/);
    await choose("SE");
    expect([field("Usual city").value, field("Time zone").value, hint("Country")]).toEqual(["", "Europe/Stockholm", "Phone numbers start with +46."]);
    expect(note()).toBe("What counts as today, the last time for orders and all times follow Stockholm. The days of orders you already have do not change. Saved phone numbers do not change. Postcodes no longer need five digits. Prices stay in euros, and the business ID stays Finnish.");
    await press("Save changes");
    expect(writes).toEqual([{ method: "PUT", path: "shop-settings", body: { country: "SE", usualCity: "", timezone: "Europe/Stockholm", expected: { country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki" } } }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(note()).toBe("");
  });

  it("is as before when the saved country is chosen again", async () => {
    await open();
    await choose("PT");
    expect(options("Time zone").map((name) => name!.replace(/ \(UTC[+-]?\d*\)$/, ""))).toEqual(["Lisbon", "Azores"]);
    await choose("FI");
    expect([field("Usual city").value, field("Time zone").value, note()]).toEqual(["Pori", "Europe/Helsinki", ""]);
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("only speaks of the time when only the time zone moves", async () => {
    Object.assign(shop, { country: "PT", timezone: "Europe/Lisbon" });
    await open();
    await type("Time zone", "Atlantic/Azores");
    expect(note()).toBe("What counts as today, the last time for orders and all times follow Azores. The days of orders you already have do not change.");
  });

  it("keeps a saved time zone that is not in the list of its country", async () => {
    shop.timezone = "Asia/Tokyo";
    await open();
    expect(field("Time zone").value).toBe("Asia/Tokyo");
    expect(options("Time zone")).toEqual(["Tokyo (UTC+9)", expect.stringMatching(/^Helsinki \(UTC\+[23]\)$/)]);
  });

  it("says that postcodes need five digits after a move to Finland, and nothing of them between two other countries (#1172)", async () => {
    Object.assign(shop, { country: "NO", usualCity: "Oslo", timezone: "Europe/Oslo" });
    await open();
    await choose("FI");
    expect(note()).toContain("Saved phone numbers do not change. Postcodes need five digits. Prices stay in euros");
    await choose("SE");
    expect(note()).toContain("Saved phone numbers do not change. Prices stay in euros");
  });

  it("shows the time zone that it would save, also after somebody else moved the shop (#1172)", async () => {
    await open();
    await choose("PT");
    await type("Time zone", "Atlantic/Azores");
    Object.assign(shop, { country: "SE", usualCity: "Umeå", timezone: "Europe/Stockholm" });
    instead["PUT shop-settings"] = stale(["country"]);
    await press("Save changes");
    await press("Load the latest version");
    expect([country(), field("Time zone").value]).toEqual(["Sweden", "Atlantic/Azores"]);
    expect(options("Time zone")[0]).toMatch(/^Azores /);
  });

  it.each([["the answer was lost", "lost"], ["somebody else moved the shop", "moved"]])("keeps the country of the shop's number when %s (#1172)", async (_, how) => {
    await open();
    await type("Phone", "040 123 4567");
    if (how === "lost") { await choose("SE"); instead["PUT shop-settings"] = "lost"; }
    else { await type("Hours", "10–18"); Object.assign(shop, { country: "SE", usualCity: "", timezone: "Europe/Stockholm", hours: "9–15" }); instead["PUT shop-settings"] = stale(["hours"]); }
    await press("Save changes");
    if (how === "moved") await press("Load the latest version");
    await press("Save changes");
    expect(shop).toMatchObject({ country: "SE", phone: "+358401234567" });
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("does not make a number that is too short into one of another country (#1172)", async () => {
    await open();
    await type("Hours", "10–18");
    Object.assign(shop, { country: "SE", usualCity: "", timezone: "Europe/Stockholm", hours: "9–15" });
    instead["PUT shop-settings"] = stale(["hours"]);
    await press("Save changes");
    await type("Phone", "040 123 45");
    await press("Load the latest version");
    writes = [];
    await press("Save changes");
    expect(writes).toEqual([]);
    expect(field("Phone").getAttribute("aria-invalid")).toBe("true");
  });

  it("does not load the page again for another setting", async () => {
    await open();
    await type("Hours", "10–18");
    await press("Save changes");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("checks the shop's number with the saved country, like the server", async () => {
    Object.assign(shop, { country: "SE", timezone: "Europe/Stockholm" });
    await open();
    // Ten digits are a whole number in Finland only, and 070 is a service number there.
    await type("Phone", "040 123 4567 8");
    await press("Save changes");
    expect(writes).toEqual([]);
    expect(field("Phone").getAttribute("aria-invalid")).toBe("true");
    await type("Phone", "070 123 45 67");
    await press("Save changes");
    expect(writes).toHaveLength(1);
  });
});

describe("customer levels", () => {
  const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
  const number = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  const write = (label: string, value: string) => act(async () => {
    const input = number(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("shows the result before saving, and saves the four numbers as one setting", async () => {
    await open("levels");
    await wait();
    expect(text(".ui-settings-result")).toBe("2 VIP5 regular9 others");
    await write("VIP: orders", "4");
    expect(text(".ui-settings-result")).toBe("… VIP… regular… others");
    await wait();
    expect(text(".ui-settings-result")).toBe("3 VIP4 regular9 others");
    await write("VIP: litres", "42.5");
    expect(text(".ui-settings-save")).toContain("1 change not saved");
    await press("Save changes");
    const rule = { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50_000, regularMinOrders: 3 };
    expect(writes).toEqual([{ method: "PUT", path: "shop-settings", body: { customerLevels: { ...rule, vipMinOrders: 4, vipMinVolumeMl: 42_500 }, expected: { customerLevels: rule } } }]);
    expect(text(".ui-settings-save")).toContain("All changes saved");
    expect(number("VIP: litres").value).toBe("42.5");
  });

  it("is not changed when the old number is typed again", async () => {
    await open("levels");
    await write("VIP: orders", "4");
    await write("VIP: orders", "5");
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("says which number is wrong, and asks for no result", async () => {
    await open("levels");
    await wait();
    const asked = reads.filter((name) => name === "customers").length;
    await write("Regular: orders", "9");
    await wait();
    expect(reads.filter((name) => name === "customers")).toHaveLength(asked);
    await press("Save changes");
    expect(writes).toHaveLength(0);
    expect(number("Regular: orders").getAttribute("aria-invalid")).toBe("true");
    expect(text(".ui-settings-banner")).toContain("Fix 1 field: Customer levels.");
  });

  it("needs the right to read customers for the result", async () => {
    await open("levels", { ...everything, canReadCustomers: false });
    await wait();
    expect(reads).not.toContain("customers");
    expect(document.querySelector(".ui-settings-result")).toBeNull();
  });
});

describe("no answer", () => {
  it("asks what is there before it tries again, so a save that worked is not refused", async () => {
    instead["PUT shop-settings"] = "lost";
    await open();
    await type("Hours", "9–18");
    await press("Save changes");
    expect(text(".ui-settings-banner")).toContain("It is not known if this was saved.");
    expect(text(".ui-settings-save")).toContain("1 change not saved");

    await press("Save changes");
    expect(writes).toHaveLength(1);
    expect(document.querySelector(".ui-settings-banner")).toBeNull();
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it.each([[500, "INTERNAL_ERROR"], [409, "CONFLICT"]])("keeps the support ID of a failed save under Details (%s) (#1115)", async (status, code) => {
    instead["PUT shop-settings"] = Response.json({ code, message: "Refused", correlationId: "settings-7f3a" }, { status });
    await open();
    await type("Hours", "9–18");
    await press("Save changes");
    expect(text(".ui-settings-banner details")).toContain("Support ID settings-7f3a");
  });

  it("keeps the support ID when a delete fails, and when the latest version does not load (#1115)", async () => {
    const failed = (correlationId: string) => Response.json({ code: "INTERNAL_ERROR", message: "Failed", correlationId }, { status: 500 });
    await open("channels");
    instead["DELETE order-sources"] = failed("delete-7f3a");
    await press("Delete Phone");
    await press("Delete");
    expect(text(".ui-settings-banner details")).toContain("Support ID delete-7f3a");

    await press("Shop details");
    await type("Hours", "9–18");
    instead["PUT shop-settings"] = stale(["hours"]);
    await press("Save changes");
    instead["GET shop-settings"] = failed("latest-7f3a");
    await press("Load the latest version");
    expect(text(".ui-settings-banner")).toContain("The latest version did not load.");
    expect(text(".ui-settings-banner details")).toContain("Support ID latest-7f3a");
  });

  it("does not send the rest, and says what was saved", async () => {
    instead["PUT payment-methods"] = "offline";
    await open();
    await type("Hours", "9–18");
    await press("Payment methods");
    await type("English note to customers", "Coins only", "Cash");
    await press("Order sources");
    await type("Name in Finnish", "Puhelin", "Phone");
    await press("Save changes");
    expect(writes.map(({ path }) => path)).toEqual(["shop-settings"]);
    expect(text(".ui-settings-banner")).toContain("Saved 1 of 3 changes. It is not known if the rest was saved.");
  });

  it("keeps the other sections working when one part does not load", async () => {
    instead["GET shop-settings"] = Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
    await open();
    expect(text(".ui-settings-card")).toContain("These settings did not load");
    await press("Order sources");
    expect(field("Name in Finnish", "Phone").value).toBe("Phone");
    await press("Shop details");
    await press("Try again");
    expect(field("Hours").value).toBe("9–17");
  });
});

describe("leaving", () => {
  const leave = async () => { await act(async () => { const link = container.querySelector<HTMLElement>('a[href="/admin/orders"]')!; link.focus(); link.click(); }); await settle(); };

  it("asks only with changes, and names what is lost", async () => {
    await open();
    await type("Hours", "9–18");
    await leave();
    expect(text("[role=dialog]")).toContain("1 change will be lost: Opening hours, 9–18.");
    // A second Enter must not lose the change.
    expect(document.activeElement?.textContent).toBe("Stay here");
    await press("Stay here");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(field("Hours").value).toBe("9–18");
    await leave();
    await press("Leave and lose it");
    expect(replace).toHaveBeenCalledWith("/admin/orders");
    expect(writes).toHaveLength(0);
  });

  it("saves and leaves, but stays when the save is refused", async () => {
    await open();
    await type("Email", "shop");
    await leave();
    await press("Save and leave");
    expect(replace).not.toHaveBeenCalled();
    expect(text(".ui-settings-banner")).toContain("Fix 1 field: Email.");
    expect(document.activeElement).toBe(field("Email"));
    await type("Email", "shop@example.com");
    await leave();
    await press("Save and leave");
    expect(shop.email).toBe("shop@example.com");
    expect(replace).toHaveBeenCalledWith("/admin/orders");
  });
});

describe("leaving with Back", () => {
  /** What the browser does with the entry the page added: it goes to the page's own entry, with the address it had. */
  const back = async (own = "/admin/settings") => {
    await act(async () => { window.history.replaceState(null, "", own); window.dispatchEvent(new PopStateEvent("popstate")); });
    await settle();
  };
  const question = () => document.querySelector("[role=dialog]");
  let go: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.spyOn(window.history, "length", "get").mockReturnValue(3);
    go = vi.spyOn(window.history, "go").mockImplementation(() => {});
  });

  it("asks, and stays with the change", async () => {
    await open("limits");
    await type("Refund window", "3");
    await back("/admin/settings?section=limits");
    expect(text("[role=dialog]")).toContain("1 change will be lost: Refund window");
    expect(document.activeElement?.textContent).toBe("Stay here");
    await press("Stay here");
    expect(field("Refund window").value).toBe("3");
    await back("/admin/settings?section=limits");
    expect(question()).not.toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it("goes through the sections before it asks", async () => {
    await open();
    await type("Hours", "9–18");
    await press("Payment methods");
    await press("Refunds and cutoff");
    await back();
    expect(section()).toBe("payments");
    await back();
    expect(section()).toBeNull();
    expect(question()).toBeNull();
    expect(field("Hours").value).toBe("9–18");
    await back();
    expect(question()).not.toBeNull();
  });

  it("goes back without the change, or after the save", async () => {
    await open();
    await type("Hours", "9–18");
    await back();
    await press("Leave and lose it");
    expect(go).toHaveBeenCalledWith(-2);
    expect(writes).toHaveLength(0);
  });

  it("saves and goes back, but stays when the save is refused", async () => {
    await open();
    await type("Email", "shop");
    await back();
    await press("Save and leave");
    expect(go).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("Email"));
    await type("Email", "shop@example.com");
    await back();
    await press("Save and leave");
    expect(shop.email).toBe("shop@example.com");
    expect(go).toHaveBeenCalledWith(-2);
    expect(question()).toBeNull();
  });
});

describe("places and sources", () => {
  it("moves the default as one change, and shows it on both places after the save (#796)", async () => {
    await open("fulfillment");
    await check("The place customers see", "Station");
    expect(field("The place customers see", "Market").checked).toBe(false);
    expect(field("The place deliveries start from", "Farm").checked).toBe(true);
    await type("Address", "Tie 3, Pori", "Market");
    expect(text(".ui-settings-save")).toContain("2 changes not saved");
    await press("Save changes");

    expect(writes.map(({ path, body }) => [path, body.isDefault])).toEqual([["fulfillment-locations/market", undefined], ["fulfillment-locations/station", true]]);
    expect(lists.places.map(({ isDefault }) => isDefault)).toEqual([false, true, true]);
    expect(text('section[aria-label="Market"] header')).not.toContain("Default");
    expect(text('section[aria-label="Station"] header')).toContain("Default");
    // The old default was reloaded, so the next save of it is not refused and does not take the default back.
    await type("Address", "Tie 4, Pori", "Market");
    await press("Save changes");
    expect(lists.places[0]).toMatchObject({ address: "Tie 4, Pori", isDefault: false });
  });

  it("adds a place and a source without an error after it was saved (#732), and keeps other changes", async () => {
    await open("channels");
    await type("Name in Finnish", "Puhelin", "Phone");
    await press("Add a source");
    await type("Name in Finnish", "Insta");
    await type("Name in English", "Instagram");
    await type("Code", "instagram");
    await press("Add source");
    expect(writes.at(-1)).toMatchObject({ method: "POST", path: "order-sources", body: { key: "INSTAGRAM", labelFi: "Insta", labelEn: "Instagram", sortOrder: 2 } });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(text(".ui-toast")).toBe("Instagram added");
    expect(document.querySelector('section[aria-label="Instagram"]')).not.toBeNull();
    expect(field("Name in Finnish", "Phone").value).toBe("Puhelin");

    await press("Pickup and delivery");
    await press("Add a place");
    instead["POST fulfillment-locations"] = Response.json({ code: "VALIDATION_ERROR", message: "Invalid", fieldErrors: { address: "Write the street and the town." } }, { status: 422 });
    await press("Add place");
    expect(text("[role=dialog] .ui-field-error")).toBe("Write the street and the town.");
  });

  it("deletes after a question, never the default place or the web shop's source", async () => {
    await open("fulfillment");
    expect(control("Delete Market")).toBeUndefined();
    await press("Delete Station");
    expect(writes).toHaveLength(0);
    await press("Delete");
    expect(writes).toMatchObject([{ method: "DELETE", path: "fulfillment-locations/station" }]);
    expect(document.querySelector('section[aria-label="Station"]')).toBeNull();
    await press("Order sources");
    expect(control("Delete Website")).toBeUndefined();
    expect(field("Code", "Website").readOnly).toBe(true);
    instead["DELETE order-sources"] = Response.json({ code: "CONFLICT", message: "Used in 3 orders." }, { status: 409 });
    await press("Delete Phone");
    await press("Delete");
    expect(text(".ui-settings-banner")).toBe("Phone was not deleted. Used in 3 orders.");
    expect(document.activeElement).toBe(container.querySelector(".ui-settings-banner"));
  });
});

describe("picker prices (#1188)", () => {
  it("shows the prices as typed, saves both prices of a berry as cents with its version, and a text with what was loaded", async () => {
    await open("pickerPrices");
    expect([field("Clean €", "Blueberry").value, field("Needs cleaning €", "Blueberry").value, field("Clean €", "Lingonberry").value]).toEqual(["2,50", "2,00", ""]);
    expect(text('section[aria-label="Lingonberry"]')).toContain("Empty: you buy only clean ones.");
    // The same price written another way is no change.
    await type("Clean €", "2,5", "Blueberry");
    await type("Needs cleaning €", "2.00", "Blueberry");
    expect(text(".ui-settings-save")).toContain("All changes saved");
    await type("Needs cleaning €", "1,8", "Blueberry");
    await type("Clean €", "4", "Lingonberry");
    await type("English", " Ripe, whole, no leaves.", "What is clean");
    expect(text(".ui-settings-save")).toContain("3 changes not saved");
    await press("Save changes");
    expect(writes).toEqual([
      { method: "PUT", path: "picker-prices/blue", body: { cleanCents: 250, needsCleaningCents: 180, expectedVersion: 1, expectedUpdatedAt: "loaded" } },
      { method: "PUT", path: "picker-prices/lingon", body: { cleanCents: 400, needsCleaningCents: null, expectedVersion: 0 } },
      { method: "PUT", path: "picker-prices/levels", body: { cleanEn: " Ripe, whole, no leaves.", expected: { cleanEn: "Ripe and whole, almost no leaves." } } },
    ]);
    expect(text(".ui-toast")).toBe("3 changes saved");
    expect(field("Needs cleaning €", "Blueberry").value).toBe("1,80");
  });

  it("empties both prices of a berry", async () => {
    await open("pickerPrices");
    await type("Needs cleaning €", "", "Blueberry");
    await type("Clean €", "", "Blueberry");
    await press("Save changes");
    expect(writes).toEqual([{ method: "PUT", path: "picker-prices/blue", body: { cleanCents: null, needsCleaningCents: null, expectedVersion: 1, expectedUpdatedAt: "loaded" } }]);
  });

  it("sends nothing while a price breaks a rule, and says it at the field that changed", async () => {
    await open("pickerPrices");
    await type("Needs cleaning €", "2,60", "Blueberry");
    await type("Needs cleaning €", "1", "Lingonberry");
    await type("English", "", "What needs cleaning");
    await press("Save changes");
    expect(writes).toEqual([]);
    expect(text(".ui-settings-banner")).toContain("Fix 3 fields: Blueberry: Needs cleaning, Lingonberry: Needs cleaning, What needs cleaning: English.");
    expect(text('section[aria-label="Blueberry"]')).toContain("Use at most the price for Clean.");
    expect(text('section[aria-label="Lingonberry"]')).toContain("Write the price for Clean first.");
    await type("Needs cleaning €", "2", "Blueberry");
    await type("Clean €", "0", "Blueberry");
    await type("Clean €", "2,555", "Lingonberry");
    await press("Save changes");
    expect(text('section[aria-label="Blueberry"]')).toContain("Write more than 0 €.");
    expect(text('section[aria-label="Lingonberry"]')).toContain("Write a price, such as 2,50.");
    await type("Clean €", "101", "Blueberry");
    await press("Save changes");
    expect(text('section[aria-label="Blueberry"]')).toContain("Write at most 100 €.");
    expect(writes).toEqual([]);
  });

  it("saves the rest when one berry was changed by somebody else, and loads only that berry again", async () => {
    await open("pickerPrices");
    await type("Clean €", "3", "Blueberry");
    await type("Clean €", "4", "Lingonberry");
    Object.assign(prices[0], { cleanCents: 270, version: 2, updatedAt: "newer" });
    await press("Save changes");
    expect(text(".ui-settings-banner")).toContain("Saved 1 of 2 changes. Maija changed Blueberry: Clean (1 Dec, 12.05). Load the latest version to see it. Your other changes stay.");
    expect(prices[1]).toMatchObject({ cleanCents: 400, version: 1 });
    await press("Load the latest version");
    expect(field("Clean €", "Blueberry").value).toBe("2,70");
    expect(field("Clean €", "Lingonberry").value).toBe("4,00");
    expect(text(".ui-settings-save")).toContain("All changes saved");
  });

  it("shows the section with the pickers' permission, and lets only pickers.manage change it", async () => {
    await open("pickerPrices", { ...everything, canReadPickers: false });
    expect([...container.querySelectorAll(".ui-settings-nav a")].map((link) => link.textContent)).not.toContain("Picker prices");
    expect(reads.filter((name) => name.startsWith("picker-prices"))).toEqual([]);
    await open("pickerPrices", { ...nothing, canReadPickers: true });
    expect(text(".ui-settings-nav [aria-current]")).toBe("Picker prices");
    expect(text(".ui-settings-view-only")).toContain("Add and change pickers");
    expect([field("Clean €", "Blueberry").disabled, field("Finnish", "What is clean").disabled]).toEqual([true, true]);
    expect(control("Save changes")).toBeUndefined();
    await open("pickerPrices", { ...nothing, canReadPickers: true, canManagePickers: true });
    expect(field("Clean €", "Blueberry").disabled).toBe(false);
    expect(document.querySelector(".ui-settings-view-only")).toBeNull();
    // Settings' own permission changes nothing here.
    await open("pickerPrices", { ...everything, canManagePickers: false });
    expect(field("Clean €", "Blueberry").disabled).toBe(true);
  });

  it("waits for both parts, and loads again only the one that failed", async () => {
    // The prices are asked first.
    instead["GET picker-prices"] = Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
    await open("pickerPrices");
    expect(text(".ui-settings-card")).toContain("These settings did not load");
    reads = [];
    await press("Try again");
    expect(reads).toEqual(["picker-prices"]);
    expect(field("Clean €", "Blueberry").value).toBe("2,50");
  });

  it("says where berries come from when none is in use, and keeps the texts", async () => {
    prices = [];
    await open("pickerPrices");
    expect(text('section[aria-label="Berries"]')).toContain("No berries in use.");
    expect(control("Open Products")!.getAttribute("href")).toBe("/admin/products");
    expect(field("Finnish", "What is clean").value).toBe("Kypsiä ja ehjiä, ei juuri lehtiä.");
    await open("pickerPrices", { ...everything, canReadProducts: false });
    expect(control("Open Products")).toBeUndefined();
  });
});

describe("permissions", () => {
  it("only shows what a reader may read, without asking for the rest", async () => {
    await open("", nothing);
    expect([...container.querySelectorAll(".ui-settings-nav a")].map((link) => link.textContent)).toEqual(["Shop details", "Payment methods", "Website chat", "Refunds and cutoff", "Customer levels", "Customer data", "Storefront"]);
    expect(reads.sort()).toEqual(["payment-methods", "shop-settings"]);
    expect(text(".ui-settings-view-only")).toContain("Change settings");
    expect(["Hours", "Country", "Usual city", "Time zone"].map((label) => field(label).disabled)).toEqual([true, true, true, true]);
    expect(control("Save changes")).toBeUndefined();
    // An address of a section that is not theirs opens the first one.
    await open("channels", nothing);
    expect(text(".ui-settings-nav [aria-current]")).toBe("Shop details");
    expect(control("Photos")).toBeUndefined();
  });

  it("follows each part's own permission", async () => {
    await open("fulfillment", { ...nothing, canReadFulfillment: true, canManageFulfillment: true, canReadSources: true });
    expect(field("Address", "Market").disabled).toBe(false);
    expect(control("Save changes")).toBeDefined();
    expect(document.querySelector(".ui-settings-view-only")).toBeNull();
    await press("Order sources");
    expect(field("Name in Finnish", "Phone").disabled).toBe(true);
    expect(control("Add a source")).toBeUndefined();
    expect(control("Delete Phone")).toBeUndefined();
    expect(text(".ui-settings-view-only")).toContain("Change order sources");
  });

  it("changes a picture only with its permission", async () => {
    await open("", { ...nothing, canReadMedia: true });
    expect(document.querySelector('section[aria-label="Shop logo"]')).not.toBeNull();
    expect(control("Replace the logo")).toBeUndefined();
    await open("", { ...nothing, canReadMedia: true, canManageMedia: true });
    // A form in a form reloads the page in a browser, and nothing is sent.
    await press("Replace the logo");
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Choose a picture"]')!;
    Object.defineProperty(input, "files", { value: [new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(document.querySelector('[role="dialog"] form')).not.toBeNull();
    expect(document.querySelector("form form")).toBeNull();
  });
});

describe("sections", () => {
  it("says how long customer data is kept, as text only and with the numbers the code uses (#1120)", async () => {
    await open("data", nothing);
    expect(text(".ui-settings-nav [aria-current]")).toBe("Customer data");
    const card = document.querySelector(".ui-settings-card")!;
    expect(card.querySelector("input, select, textarea, button, a")).toBeNull();
    expect(document.querySelector(".ui-settings-view-only")).toBeNull();
    expect(card.textContent).toContain(`Can be erased ${PROFILE_KEPT_MONTHS} months after`);
    expect(card.textContent).toContain(`the ${PROFILE_KEPT_MONTHS} months count from the day the profile was added`);
    expect(card.textContent).toContain(`for ${CONTACT_CONFIRMATION_MONTHS} months from that day`);
    expect([PROFILE_KEPT_MONTHS, CONTACT_CONFIRMATION_MONTHS]).toEqual([24, 12]);
    expect(card.textContent).toContain("A profile is never erased by itself.");
    expect(card.textContent).toContain("Request counts: the next day.");
    expect(card.textContent).toContain("Places in the waiting list: 7 days after they move to the Archive.");
  });

  it("ends every line of what browsers store with one full stop (#1211)", async () => {
    await open("storefront");
    const lines = [...document.querySelectorAll(".ui-settings-stored small")].map(({ textContent }) => textContent);
    expect(lines).toContain("Cookie better-auth.session_token. Until sign-out or until the browser closes. The sign-in works for at most 8 hours.");
    for (const line of lines) expect(line).toMatch(/[^.]\.$/);
  });

  it("keeps the address, older links too", async () => {
    await open("danger");
    expect(text(".ui-settings-nav [aria-current]")).toBe("Refunds and cutoff");
    await open("themes");
    expect(control("Look and theme")!.getAttribute("href")).toBe("/admin/theme");
    await press("Payment methods");
    expect(section()).toBe("payments");
  });

  it("turns the counting of visits on (#1252)", async () => {
    await open("storefront");
    const box = [...container.querySelectorAll("label")].find((label) => label.textContent === "Count visits")!.querySelector("input")!;
    expect(box.checked).toBe(false);
    await act(async () => box.click());
    await press("Save changes");
    expect(shop).toMatchObject({ visitCountingEnabled: true, reviewsVisible: shop.reviewsVisible });
  });

  it("turns the waiting list off with a note of what else changes (#1196)", async () => {
    shop = { ...shop, waitingListVisible: true };
    await open("storefront");
    const box = [...container.querySelectorAll("label")].find((label) => label.textContent === "Waiting list")!.querySelector("input")!;
    const note = "Everybody already on the list stays under Orders, Waiting list";
    expect([box.checked, text().includes(note)]).toEqual([true, false]);
    await act(async () => box.click());
    expect(text()).toContain(note);
    await press("Save changes");
    expect(shop).toMatchObject({ waitingListVisible: false, pickersVisible: false });
  });

  it("turns the customer's order page on, and off with a note about the links that were sent (#1218)", async () => {
    await open("storefront");
    const box = () => [...container.querySelectorAll("label")].find((label) => label.textContent === "Customers can follow their order")!.querySelector("input")!;
    expect(box().checked).toBe(false);
    await act(async () => box().click());
    await press("Save changes");
    expect(shop).toMatchObject({ orderPageVisible: true });
    expect(text()).not.toContain("Nothing is deleted");
    await act(async () => box().click());
    expect(text()).toContain("Nothing is deleted: turn it on again, and every link works again.");
    await press("Save changes");
    expect(shop).toMatchObject({ orderPageVisible: false });
  });

  it("opens one section at a time on a phone, with the switch and the save bar", async () => {
    phone = true;
    await open();
    expect(text("#ui-header-heading")).toBe("Settings");
    expect(document.querySelector(".ui-settings-card")).toBeNull();
    await act(async () => container.querySelector<HTMLElement>("[role=switch]")!.click());
    expect(text(".ui-settings-bar")).toBe("1 changeDiscardSave");
    await act(async () => container.querySelector<HTMLElement>('.ui-settings-nav a[href$="limits"]')!.click());
    expect(text("#ui-header-heading")).toBe("Refunds and cutoff");
    expect(document.querySelector(".ui-settings-nav")).toBeNull();
    await type("Refund window", "3");
    expect(text(".ui-settings-bar")).toContain("2 changes");
    await press("Save");
    expect(shop).toMatchObject({ active: false, refundWindowDays: 3 });
    expect(document.querySelector(".ui-settings-bar")).toBeNull();
    await press("All settings");
    expect(section()).toBeNull();
  });
});
