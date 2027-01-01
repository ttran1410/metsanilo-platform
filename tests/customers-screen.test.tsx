// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); window.addEventListener("popstate", notify); return () => { listeners.delete(notify); window.removeEventListener("popstate", notify); }; };
  return { useRouter: () => router, useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/customers" };
});

import { CustomerPage } from "@/app/admin/customers/[id]/customer-page";
import type { CustomerPermissions } from "@/app/admin/customers/customer-presentation";
import { CustomersWorkspace } from "@/app/admin/customers/customers-workspace";
import type { CustomerProfile, OrderItem } from "@/app/admin/customers/types/customer-profile";
import type { CustomerLink } from "@/domain/order-links";
import type { CustomerRow } from "@/app/admin/customers/types/customer-row";
import { CUSTOMERS_ADDRESS, customersRequestPath, movedCustomersUrl, nextCustomerSort } from "@/app/admin/customers/url-state";
import { parseAdminListAddress } from "@/app/admin/shared/use-admin-list";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { setShopLocation } from "@/app/admin/shared/shop-location";
import { PORI } from "./shop-location-setup";
import { shownText } from "./shown-text";

const everything: CustomerPermissions = { canEdit: true, canWriteConsent: true, canResolveIdentity: true, canErase: true, canRetain: true, canCreateOrder: true, canReadOrders: true, canReadReviews: true, canAskForReview: true };
const nothing = Object.fromEntries(Object.keys(everything).map((name) => [name, false])) as CustomerPermissions;
const LOADED = "2026-08-01T08:00:00.000Z";
const levelRule = { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50000, regularMinOrders: 3 };
const products = [{ id: "blue", nameFi: "Mustikka", nameEn: "Bilberry", color: "blue" as const }];

const order = (id: string, values: Partial<OrderItem> = {}): OrderItem => ({ id, publicReference: `MN-${id}`, customerName: "Aino Laine", productId: "blue", productNameFi: "Mustikka", productNameEn: "Bilberry", packageLabelFi: "1 l", packageLabelEn: "1 l", status: "PICKED_UP", fulfillmentDate: "2026-08-02", fulfillmentMethod: "PICKUP", volumeMl: 1000, finalTotalCents: 2500, itemSubtotalCents: 2500, createdAt: "2026-08-01T08:00:00.000Z", ...values });
function person(id: string, name: string, values: Partial<CustomerRow> = {}, totalOrders = 1): CustomerRow {
  return {
    id, name, mobile: "+358401234567", email: null, marketingConsent: false, marketingConsentStatus: "UNKNOWN", notes: null, facebookProfile: null, version: 1, consentVersion: 1, updatedAt: "2026-08-01T08:00:00.000Z",
    metrics: { totalOrders, completedOrders: totalOrders, noShowCount: 0, lifetimeLitres: 1000, totalSpendCents: 2500, lastFulfillmentDate: "2026-08-02", level: null, preferredMethod: "PICKUP", reviewCount: 0, averageRating: null, primaryAddress: null }, ...values,
  };
}

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
let people: CustomerRow[];
let more: Record<string, Partial<CustomerProfile>>;
let writes: Array<{ request: string; body: Record<string, unknown> }>;
/** Answers instead of the server, by "METHOD path after customers/". Used once. */
let instead: Record<string, Response | "offline">;

const profileOf = (customer: CustomerRow): CustomerProfile => ({
  customer, metrics: customer.metrics!, anonymized: customer.mobile?.startsWith("ANONYMIZED-") ?? false, levelRule, erasableReviewCount: 0, orders: [order("1")], reviews: [], audit: [],
  timelineBySeason: [{ sharedSeasonId: "s1", nameFi: "Kesä", nameEn: "Summer", startDate: "2026-06-01", endDate: "2026-08-31", archivedAt: null, orderCount: 1, fulfilledMl: 1000, orders: [order("1")] }],
  identityConflicts: customer.duplicate?.pairedWith.map((id) => ({ id, name: people.find((other) => other.id === id)!.name, reasons: customer.duplicate!.reasons })) ?? [], ...more[customer.id],
});
const refusal = (code: string, message = "Refused", status = 409, detail?: unknown, fieldErrors?: object) => Response.json({ code, message, detail, fieldErrors }, { status });

const linkOf = (values: Partial<CustomerLink> = {}): CustomerLink => ({ link: { state: "NONE" }, review: null, reviewRejected: false, cannotAsk: null, ...values });
async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  const path = url.pathname.replace("/api/admin/customers", "").slice(1);
  const method = init?.method ?? "GET";
  const planned = instead[`${method} ${path}`];
  if (planned) delete instead[`${method} ${path}`];
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (method !== "GET") writes.push({ request: `${method} ${path}`, body });
  if (planned === "offline") throw new TypeError("Failed to fetch");
  if (planned) return planned;
  const [id, action] = path.split("/");
  const customer = people.find((other) => other.id === id);
  if (method === "GET" && !id) {
    const view = url.searchParams.get("view");
    const ending = people.filter(({ dataEnd }) => dataEnd);
    const items = view === "duplicates" ? people.filter(({ duplicate }) => duplicate) : view === "ending" ? ending : people;
    return Response.json({ data: { items, total: items.length, levelRule, summary: { totalCustomers: people.length, vipCount: 0, regularCount: 0, duplicateCount: people.filter(({ duplicate }) => duplicate).length, endingCount: ending.length, consentCount: 0 } } });
  }
  if (!id) return Response.json({ data: people[people.push(person("new", String(body.name), body as Partial<CustomerRow>, 0)) - 1] });
  if (!customer) return refusal("NOT_FOUND", "Customer not found", 404);
  if (method === "GET") return Response.json({ data: { dataEnd: customer.dataEnd, ...profileOf(customer) } });
  if (method === "PATCH") {
    if (body.action === "merge") { people = people.filter((other) => other.id !== body.duplicateId); customer.duplicate = null; }
    else {
      if (body.expectedVersion !== customer.version) return refusal("STALE_VERSION");
      const values = { ...body };
      delete values.action; delete values.expectedVersion; delete values.expectedConsentVersion;
      Object.assign(customer, values, { version: customer.version! + 1 });
    }
  } else if (method === "POST" && !action) Object.assign(customer, { name: "Anonymized customer", mobile: `ANONYMIZED-${id}`, email: null, notes: null, dataEnd: null });
  else if (action === "contact-confirmation" || action === "retention-hold") customer.dataEnd = null;
  else if (action === "identity") for (const one of people) one.duplicate = null;
  return Response.json({ data: { ...customer } });
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
const shell = (screen: ReactNode) => createElement("div", null,
  createElement("a", { href: "/admin/orders" }, "Orders"), createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }), screen, createElement(AdminToastRegion));
async function openList(query = "", permissions = everything) {
  window.history.replaceState(null, "", `/admin/customers${query}`);
  await act(async () => root.render(shell(createElement(CustomersWorkspace, { products, permissions }))));
  await settle();
}
async function openProfile(id = "aino", permissions = everything) {
  window.history.replaceState(null, "", `/admin/customers/${id}`);
  await act(async () => root.render(shell(createElement(CustomerPage, { customerId: id, products, permissions }))));
  await settle();
}
const clean = (text: string | null) => (text ?? "").replace(/ /g, " ");
const text = (selector?: string) => { const element = selector ? document.querySelector(selector) : document.body; return element ? clean(shownText(element)) : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].findLast((item) => clean(item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
function field(label: string) {
  const found = [...document.querySelectorAll("label")].findLast((item) => clean(shownText(item)).replace(/\s*optional$/, "").startsWith(label));
  const labelled = document.querySelector<HTMLInputElement>(`textarea[aria-label="${label}"], select[aria-label="${label}"]`);
  const input = labelled ?? (found?.htmlFor ? document.getElementById(found.htmlFor) : found?.querySelector("input"));
  expect(input, label).toBeTruthy();
  return input as HTMLInputElement;
}
async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
const tick = (label: string) => act(async () => field(label).click());
const links = (prefix: string) => [...document.querySelectorAll<HTMLAnchorElement>(`a[href^="${prefix}"]`)].map((link) => link.getAttribute("href"));
const aino = () => people.find(({ id }) => id === "aino")!;
/** Another person saves while this page stays as it is. */
const elsewhere = (values: Partial<CustomerRow>) => { people = people.map((one) => one.id === "aino" ? { ...one, ...values, version: one.version! + 1 } : one); };
const makeDuplicates = (values: Partial<CustomerRow> = {}) => {
  people = [person("aino", "Aino Laine", { duplicate: { pairedWith: ["other"], reasons: ["PHONE"] } }, 6), person("other", "A. Laine", { email: "aino@example.com", duplicate: { pairedWith: ["aino"], reasons: ["PHONE"] }, ...values })];
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  phone = false; writes = []; instead = {}; more = {};
  people = [person("aino", "Aino Laine", { notes: "Small crates" }), person("mikko", "Mikko Koski")];
  Object.values(router).forEach((mock) => mock.mockReset());
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setShopLocation(PORI);
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the address of the list", () => {
  const path = (query: string) => Object.fromEntries(new URL(customersRequestPath(parseAdminListAddress(new URLSearchParams(query), CUSTOMERS_ADDRESS), "2027-07-14"), "http://shop").searchParams);

  it("asks the server for the view, the filters, the order and the page", () => {
    expect(path("")).toEqual({ limit: "25" });
    expect(path("view=vip&q= 040 &productId=blue&last=30&sort=-spent&page=2&pageSize=50")).toEqual({ view: "vip", q: "040", productId: "blue", lastOrderFrom: "2027-06-14", sort: "spend_desc", page: "2", limit: "50" });
    // "Last 12 months" and "Over a year ago" share no day and leave none out.
    expect(path("last=365")).toMatchObject({ lastOrderFrom: "2026-07-14" });
    expect(path("last=older")).toEqual({ lastOrderTo: "2026-07-13", limit: "25" });
    expect(path("view=nobody&last=7&sort=mobile&page=0")).toEqual({ limit: "25" });
    // Nearest end first, also after another view was sorted by what this one does not show (#1225).
    expect(path("view=ending&sort=-spent")).toEqual({ view: "ending", limit: "25" });
    expect(path("view=ending&sort=name")).toEqual({ view: "ending", sort: "name_asc", limit: "25" });
  });

  it("sorts each column in its one direction, and a second click goes back", () => {
    expect(nextCustomerSort("name", "")).toBe("name");
    expect(nextCustomerSort("spent", "name")).toBe("-spent");
    expect(nextCustomerSort("spent", "-spent")).toBe("");
  });

  it("leads old links to the new place", () => {
    expect(movedCustomersUrl({ customer: "c 1", filter: "vip" })).toBe("/admin/customers/c%201");
    expect(movedCustomersUrl({ filter: "conflicts" })).toBe("/admin/customers?view=duplicates");
    expect(movedCustomersUrl({ filter: "vip", q: "aino" })).toBe("/admin/customers?view=vip&q=aino");
    expect(movedCustomersUrl({ filter: "all" })).toBe("/admin/customers");
    expect(movedCustomersUrl({ view: "vip", open: "c1" })).toBeNull();
  });
});

describe("the preview", () => {
  it("answers who is calling, and leads to a new order for this customer", async () => {
    await openList("?open=aino");
    expect(text(".ui-list-preview")).toContain("+358 40 123 4567");
    expect(text(".ui-customer-latest")).toContain("Bilberry 1 L25 €");
    expect(control("New order")!.getAttribute("href")).toBe("/admin/manual-orders?customer=aino");
    expect(control("Open profile")!.getAttribute("href")).toBe("/admin/customers/aino");
  });

  it("offers only what the person may do", async () => {
    await openList("?open=aino", nothing);
    for (const label of ["New customer", "New order", "Edit profile", "Edit note"]) expect(control(label), label).toBeUndefined();
    expect(text()).toContain("You can look, but not change customers.");
  });

  it("says that a customer is gone, and that one did not load", async () => {
    await openList("?open=joined");
    expect(text(".ui-list-preview")).toContain("This customer does not exist");
    instead["GET gone"] = refusal("INTERNAL_ERROR", "Failed", 500);
    await openList("?open=gone");
    expect(text(".ui-list-preview")).toContain("The customer did not load");
  });
});

describe("somebody else changed the profile first (#1118)", () => {
  const changed = (...changedFields: string[]) => refusal("STALE_VERSION", "Changed", 409, { changedFields, updatedBy: "Maija Mäkinen", updatedAt: "2026-08-02T07:15:00.000Z" });

  it("names the person and the fields in the form, and sends when the profile was read", async () => {
    await openProfile();
    await press("Edit");
    instead["PATCH aino"] = changed("contact", "marketingConsent");
    await press("Save");
    expect(text("[role=dialog]")).toMatch(/Maija Mäkinen changed contact details, answer about offers \(.+\)\. Their changes are shown now, and yours are kept\./);
    expect(writes[0].body).toMatchObject({ expectedVersion: 1, expectedUpdatedAt: LOADED });
  });

  it("names them too when the latest version does not load", async () => {
    await openProfile();
    await press("Edit");
    instead["PATCH aino"] = changed("city");
    instead["GET aino"] = "offline";
    await press("Save");
    expect(text("[role=dialog]")).toMatch(/Maija Mäkinen changed city \(.+\)\. The latest version did not load\. Try again\./);
  });

  it("names them at the note, and before joining", async () => {
    await openList("?open=aino");
    await press("Edit note");
    await type("Note", "Calls first");
    instead["PATCH aino"] = changed("city");
    await press("Save note");
    expect(text(".ui-customer-note")).toMatch(/Maija Mäkinen changed city \(.+\)\. Save again to keep your note\./);
    expect(writes[0].body).toMatchObject({ expectedVersion: 1, expectedUpdatedAt: LOADED });
  });
});

it("shows one main button for the customer and a quiet Cancel while a note is written (#1118)", async () => {
  const mains = () => [...document.querySelectorAll(".ui-button-main")].map((item) => shownText(item));
  await openList("?open=aino");
  expect(mains()).toEqual(["New customer", "New order"]);
  await press("Edit note");
  expect(mains()).toEqual(["New customer", "Save note"]);
  expect(control("Cancel")!.className).toContain("ui-button-quiet");
  await openProfile();
  await press("Edit note");
  expect(mains()).toEqual(["Save note"]);
  phone = true;
  await act(async () => root.unmount());
  root = createRoot(container);
  await openProfile();
  await press("Edit note");
  expect(mains()).toEqual(["Save note"]);
});

it("keeps the shape of the page while the customer loads (#1118)", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
  await openProfile();
  const loading = document.querySelector("main [role=status]")!;
  expect(shownText(loading)).toBe("Loading the customer");
  expect(loading.querySelectorAll("i")).toHaveLength(4);
});

describe("a note that is not saved (#807)", () => {
  const leave = async () => { await act(async () => container.querySelector<HTMLElement>('a[href="/admin/orders"]')!.click()); await settle(); };

  it("survives a reload of the same customer and is saved over their other changes", async () => {
    await openList("?open=aino");
    await press("Edit note");
    await type("Note", "Calls first");
    elsewhere({ email: "aino@example.com" });
    // Saving the profile of the same customer reloads both the list and the preview.
    await press("Edit profile");
    await press("Save");
    expect(field("Note").value).toBe("Calls first");
    await press("Save");
    await press("Save note");
    expect(aino()).toMatchObject({ notes: "Calls first", email: "aino@example.com" });
    expect(text(".ui-customer-note")).toContain("Calls first");
  });

  it("asks before another customer takes its place, and goes there only after the answer", async () => {
    await openList("?open=aino");
    await press("Edit note");
    await type("Note", "Calls first");
    await act(async () => window.history.replaceState(null, "", "/admin/customers?open=mikko"));
    await settle();
    expect(text("[role=alertdialog]")).toContain("Leave without saving?");
    expect(text(".ui-list-preview")).toContain("Aino Laine");
    await press("Keep writing");
    expect(window.location.search).toBe("?open=aino");
    expect(field("Note").value).toBe("Calls first");

    await act(async () => window.history.replaceState(null, "", "/admin/customers?open=mikko"));
    await settle();
    await press("Discard the note");
    expect(text(".ui-list-preview")).toContain("Mikko Koski");
    expect(document.querySelector("textarea")).toBeNull();
    expect(writes).toEqual([]);
  });

  it("shows the note somebody else wrote before it is replaced", async () => {
    await openProfile();
    await press("Edit note");
    await type("Note", "Calls first");
    elsewhere({ notes: "Allergic to nuts" });
    await press("Save note");
    expect(aino().notes).toBe("Allergic to nuts");
    expect(text(".ui-customer-note")).toContain("The note now says: “Allergic to nuts”");
    expect(field("Note").value).toBe("Calls first");
    await press("Save note");
    expect(aino().notes).toBe("Calls first");
  });

  it("is refused too when a reload already brought the note somebody else wrote", async () => {
    await openProfile();
    await press("Edit note");
    await type("Note", "Calls first");
    elsewhere({ notes: "Allergic to nuts" });
    await press("Confirm contact");
    await press("Confirm contact");
    await press("Save note");
    expect(aino().notes).toBe("Allergic to nuts");
    expect(text(".ui-customer-note")).toContain("The note now says: “Allergic to nuts”");
  });

  it("is gone with the personal data", async () => {
    await openProfile();
    await press("Edit note");
    await type("Note", "Calls first");
    await leave();
    expect(text("[role=alertdialog]")).toContain("Leave without saving?");
    await press("Keep writing");
    await press("Erase personal data");
    await press("Erase personal data");
    expect(document.querySelector("textarea")).toBeNull();
    await leave();
    expect(document.querySelector("[role=alertdialog]")).toBeNull();
  });
});

describe("two profiles that did not load (#1118)", () => {
  for (const small of [false, true]) it(`can be loaded again on a ${small ? "phone" : "computer"}`, async () => {
    phone = small;
    makeDuplicates();
    instead["GET other"] = "offline";
    await openList("?view=duplicates&open=aino");
    expect(text(".ui-list-preview")).toContain("The profiles did not load.");
    await press("Try again");
    expect(text(".ui-list-preview")).toContain("A. Laine");
    expect(text(".ui-list-preview")).not.toContain("did not load");
  });
});

describe("joining two profiles", () => {
  const ready = async () => {
    await openList("?view=duplicates&open=aino");
    await press("Compare");
    await type("Why do they belong", "Same phone");
  };

  it("says what is added and lost, and joins only after a reason and an answer about the names", async () => {
    makeDuplicates({ facebookProfile: "alaine", preferredLanguage: "en" });
    aino().facebookProfile = "aino.laine";
    await openList("?view=duplicates&open=aino");
    expect(text(".ui-list-preview")).toContain("Two profiles have the same phone number.");
    await press("Compare");
    const rows = Object.fromEntries([...document.querySelectorAll(".ui-customer-join tbody tr")].map((row) => [clean(row.children[0].textContent), clean(row.children[2].textContent)]));
    expect(rows).toMatchObject({ Phone: "+358 40 123 4567", Email: "aino@example.com (added)", Facebook: "alaine (not kept)", Orders: "1" });

    await press("Join profiles");
    expect(writes).toEqual([]);
    expect(text("[role=dialog]")).toContain("Write a short reason.");
    expect(text("[role=dialog]")).toContain("One person or two?");
    expect(text("[role=dialog]")).toContain("Choose one.");
    expect([field("Two people").checked, field("One person").checked]).toEqual([false, false]);
    await type("Why do they belong", " Same phone ");
    await tick("One person");
    await press("Join profiles");
    expect(writes).toEqual([{ request: "PATCH aino", body: { action: "merge", duplicateId: "other", reason: "Same phone", keepOtherName: false, confirmProfilePrecedence: false, primaryVersion: 1, primaryUpdatedAt: LOADED, duplicateVersion: 1, duplicateUpdatedAt: LOADED } }]);
    expect(text(".ui-toast")).toContain("Joined. Aino Laine now has 7 orders.");
    expect(text()).toContain("No duplicates left");
    expect(document.querySelector(".ui-list-state .lucide-check-check")).not.toBeNull();
  });

  it("keeps both names of a couple (#1175)", async () => {
    makeDuplicates({ secondNames: ["Olli Laine"] });
    await ready();
    expect(text("[role=dialog]")).toContain("Two people share the number. “A. Laine” stays on the profile as “Also orders”.");
    expect(text("[role=dialog]")).toContain("One person. The name “A. Laine” does not stay.");
    expect(text(".ui-customer-join")).toContain("Olli Laine (added)");
    await tick("Two people");
    await press("Join profiles");
    expect(writes[0].body).toMatchObject({ action: "merge", keepOtherName: true });
  });

  it("asks nothing about a name that is on the profile already (#1175)", async () => {
    makeDuplicates();
    aino().secondNames = ["a. LAINE"];
    await ready();
    expect(text("[role=dialog]")).not.toContain("One person or two?");
    await press("Join profiles");
    expect(writes[0].body).not.toHaveProperty("keepOtherName");
  });

  it("says 0 orders on both sides", async () => {
    makeDuplicates();
    for (const { metrics } of people) metrics!.totalOrders = 0;
    await openList("?view=duplicates&open=aino");
    await press("Compare");
    const orders = [...document.querySelectorAll(".ui-customer-join tbody tr")].find((row) => row.children[0].textContent === "Orders")!;
    expect([...orders.children].map((cell) => clean(cell.textContent))).toEqual(["Orders", "0", "0"]);
  });

  it("keeps the other one, and asks again about the names and what differs", async () => {
    makeDuplicates({ preferredLanguage: "en" });
    aino().preferredLanguage = "fi";
    await ready();
    await tick("One person");
    await tick("I checked what differs");
    await press("Keep the other one instead");
    expect(field("One person").checked).toBe(false);
    expect(text("[role=dialog]")).toContain("keeps the language of A. Laine");
    await tick("One person");
    await press("Join profiles");
    expect(writes).toEqual([]);
    await tick("I checked what differs");
    await press("Join profiles");
    expect(writes[0]).toMatchObject({ request: "PATCH other", body: { duplicateId: "aino", confirmProfilePrecedence: true } });
  });

  it("compares again when a profile changed meanwhile", async () => {
    makeDuplicates();
    await ready();
    await tick("One person");
    instead["PATCH aino"] = refusal("STALE_VERSION");
    elsewhere({ name: "Aino Mäki" });
    await press("Join profiles");
    expect(text("[role=dialog]")).toContain("Somebody else changed one of the profiles. Compare the profiles again.");
    await press("Compare again");
    expect(text(".ui-customer-join")).toContain("Aino Mäki");
    expect(field("One person").checked).toBe(false);
    expect(field("Why do they belong").value).toBe("Same phone");
    await tick("One person");
    await press("Join profiles");
    expect(writes.at(-1)!.body).toMatchObject({ primaryVersion: 2 });
  });

  it("keeps both with a reason", async () => {
    makeDuplicates();
    await openList("?view=duplicates&open=aino");
    await press("Keep both");
    await press("Keep both");
    expect(writes).toEqual([]);
    await type("How do you know", "Mother and daughter");
    await press("Keep both");
    expect(writes).toEqual([{ request: "POST aino/identity", body: { action: "KEEP_SEPARATE", duplicateId: "other", reason: "Mother and daughter" } }]);
    expect(text()).toContain("No duplicates left");
  });

  it("is not offered without the permission (#604)", async () => {
    makeDuplicates();
    await openList("?view=duplicates&open=aino", { ...everything, canResolveIdentity: false });
    for (const label of ["Compare", "Keep both"]) expect(control(label), label).toBeUndefined();
    expect(text(".ui-list-preview")).toContain("You can look, but not join profiles.");
    await openProfile("aino", { ...everything, canResolveIdentity: false });
    expect(text()).toContain("A. Laine may be the same person.");
    expect(control("Compare")).toBeUndefined();
  });

  it("opens the profile that was kept", async () => {
    makeDuplicates();
    await openProfile();
    await press("Compare");
    await type("Why do they belong", "Same phone");
    await press("Keep the other one instead");
    await tick("One person");
    await press("Join profiles");
    expect(router.replace).toHaveBeenCalledWith("/admin/customers/other");
  });
});

describe("the form", () => {
  describe("the second names (#1175)", () => {
    const names = () => [...document.querySelectorAll<HTMLInputElement>('[aria-label^="Other name"]')];
    async function write(index: number, value: string) {
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(names()[index], value); names()[index].dispatchEvent(new Event("input", { bubbles: true })); });
    }

    it("corrects, adds and removes names, with the focus where the person goes on", async () => {
      aino().secondNames = ["Sari Virtanne", "Olli Laine"];
      await openProfile();
      await press("Edit");
      await write(0, "Sari Virtanen");
      await press("Remove Olli Laine");
      expect(document.activeElement).toBe(names()[0]);
      await press("Add a name");
      expect(document.activeElement).toBe(names()[1]);
      await write(1, " Ville Laine ");
      await press("Add a name");
      await press("Save");
      expect(writes[0].body).toMatchObject({ secondNames: ["Sari Virtanen", "Ville Laine"], expectedVersion: 1 });
      expect(text(".ui-toast")).toContain("Profile saved");

      await press("Edit");
      await press("Remove Sari Virtanen");
      await press("Remove Ville Laine");
      expect(document.activeElement).toBe(control("Add a name"));
      await press("Save");
      expect(writes[1].body).toMatchObject({ secondNames: [] });
    });

    it("refuses a name that is there already or too short, and sends nothing about names that did not change", async () => {
      aino().secondNames = ["Sari Mäkelä"];
      await openProfile();
      await press("Edit");
      await press("Save");
      expect(writes[0].body).not.toHaveProperty("secondNames");
      writes = [];
      await press("Edit");
      for (const index of [1, 2, 3]) { await press("Add a name"); await write(index, ["", "sari  makela", "AINO laine", "S"][index]); }
      await press("Save");
      expect(writes).toEqual([]);
      expect(names().map((input) => input.getAttribute("aria-invalid"))).toEqual([null, "true", "true", "true"]);
      expect(document.activeElement).toBe(names()[1]);
      expect(text("[role=dialog]")).toContain("This name is on the profile already.");
      expect(text("[role=dialog]")).toContain("Write the whole name, or remove it.");
    });

    it("asks before it drops a removed name, and keeps own names when somebody else changed the profile", async () => {
      aino().secondNames = ["Sari Laine"];
      await openProfile();
      await press("Edit");
      await press("Remove Sari Laine");
      await press("Cancel");
      expect(document.body.textContent).toContain("Leave without saving?");
      await press("Stay here");
      elsewhere({ city: "Rauma" });
      await press("Save");
      expect(text("[role=dialog]")).toContain("yours are kept");
      expect([names().length, field("City").value]).toEqual([0, "Rauma"]);
      await press("Save");
      expect(writes.at(-1)!.body).toMatchObject({ secondNames: [], expectedVersion: 2 });
    });

    it("keeps the names somebody else added or removed in the meantime, next to the own changes", async () => {
      aino().secondNames = ["Olli Laine", "Ville Laine", "Liisa Lain"];
      await openProfile();
      await press("Edit");
      await press("Remove Olli Laine");
      await write(1, "Liisa Laine");
      await press("Add a name");
      await write(2, "Matti Laine");
      elsewhere({ secondNames: ["Olli Laine", "Liisa Lain", "Sari Laine"] });
      await press("Save");
      expect(names().map((input) => input.value)).toEqual(["Sari Laine", "Liisa Laine", "Matti Laine"]);
      await press("Save");
      expect(writes.at(-1)!.body).toMatchObject({ secondNames: ["Sari Laine", "Liisa Laine", "Matti Laine"], expectedVersion: 2 });
    });

    it("sends no names when only an empty line was added and somebody else added a name", async () => {
      await openProfile();
      await press("Edit");
      await press("Add a name");
      elsewhere({ secondNames: ["Sari Laine"] });
      await press("Save");
      expect(names().map((input) => input.value)).toEqual(["Sari Laine"]);
      await press("Save");
      expect(writes.at(-1)!.body).not.toHaveProperty("secondNames");
    });

    it("are not part of a new customer", async () => {
      await openList();
      await press("New customer");
      expect(control("Add a name")).toBeUndefined();
    });
  });

  it("changes a customer whose number moved to its new owner, and who has no contact left (#1176)", async () => {
    Object.assign(aino(), { mobile: null, email: null, facebookProfile: null });
    await openProfile();
    await press("Edit");
    await type("City", "Rauma");
    await press("Save");
    expect(writes.at(-1)!.body).toMatchObject({ city: "Rauma", email: null });
  });

  it("adds a customer who can be reached, and opens them", async () => {
    await openList();
    // A phone hides the inner part, so it reads "New" (#1117).
    expect(document.querySelector(".ui-header-new > span > span")?.textContent).toBe(" customer");
    await press("New customer");
    await press("Add customer");
    expect(text("[role=dialog]")).toContain("Write a name.");
    expect(text("[role=dialog]")).toContain("Write a phone number, an email or a Facebook profile.");
    await type("Name", "Sari Niemi");
    await type("Email", "sari@example.com");
    await press("Add customer");
    expect(writes[0]).toMatchObject({ request: "POST ", body: { name: "Sari Niemi", email: "sari@example.com", mobile: null } });
    // Consent was not touched, so it is not sent.
    expect(writes[0].body).not.toHaveProperty("marketingConsent");
    expect(window.location.search).toBe("?open=new");
  });

  it("leads to the customer who already has these details", async () => {
    await openList();
    await press("New customer");
    await type("Name", "Aino L");
    await type("Phone", "040 123 4567");
    instead["POST "] = refusal("CUSTOMER_ALREADY_EXISTS", "Exists", 409, { customerId: "aino" });
    await press("Add customer");
    expect(text("[role=dialog]")).toContain("A customer with these contact details is already here.");
    expect(control("Open profile")!.getAttribute("href")).toBe("/admin/customers/aino");
  });

  it("says what is wrong with a phone number, and leaves one alone that was not changed (#1157)", async () => {
    aino().mobile = "+35840555";
    await openProfile();
    await press("Edit");
    await type("City", "Pori");
    await press("Save");
    expect(writes[0].body).toMatchObject({ city: "Pori" });
    expect(writes[0].body).not.toHaveProperty("mobile");

    await press("Edit");
    await type("Phone", "040 555");
    await press("Save");
    expect(text("[role=dialog]")).toContain("The number is too short. Please check it.");
    expect(writes).toHaveLength(1);
    await type("Phone", "040 555 1234");
    instead["PATCH aino"] = refusal("VALIDATION_ERROR", "Invalid phone number", 422, undefined, { mobile: "PHONE_UNKNOWN_COUNTRY" });
    await press("Save");
    expect(text("[role=dialog]")).toContain("We do not know this country code. Please check it.");
  });

  it("sends the number with the code that the field showed, and opens the shop's keyboard for the postcode (#1172)", async () => {
    setShopLocation({ country: "SE", usualCity: "", timezone: "Europe/Stockholm" });
    aino().mobile = "+46709998877";
    await openProfile();
    await press("Edit");
    expect(field("Postal code").inputMode).toBe("");
    await type("Phone", "070 123 45 67");
    await press("Save");
    expect(writes[0].body).toMatchObject({ mobile: "+46701234567" });
  });

  it("asks before it closes when only the country of the number was changed (#1157)", async () => {
    await openProfile();
    await press("Edit");
    await press("Country code: Finland, +358");
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent === "Sweden+46")!.click());
    await press("Cancel");
    expect(document.body.textContent).toContain("Leave without saving?");
  });

  it("takes in what somebody else changed and keeps what was typed here", async () => {
    await openProfile();
    await press("Edit");
    await type("City", "Pori");
    elsewhere({ email: "aino@example.com" });
    await press("Save");
    expect(text("[role=dialog]")).toContain("Somebody else changed this profile.");
    expect([field("City").value, field("Email").value]).toEqual(["Pori", "aino@example.com"]);
    await press("Save");
    expect(aino()).toMatchObject({ city: "Pori", email: "aino@example.com" });
  });

  it("does not claim that nothing was saved when no answer came", async () => {
    await openProfile();
    await press("Edit");
    instead["PATCH aino"] = "offline";
    await press("Save");
    expect(text("[role=dialog]")).toContain("It is not known if the change was saved.");
  });
});

describe("links on the profile follow the permission of their target (#604)", () => {
  it("shows plain text to somebody who may only read customers", async () => {
    more.aino = { reviews: undefined };
    await openProfile("aino", nothing);
    expect(text()).toContain("MN-1");
    expect(links("/admin/orders/")).toEqual([]);
    expect(links("/admin/manual-orders")).toEqual([]);
    expect(control("Reviews 0")).toBeUndefined();
    for (const label of ["Edit", "Edit note", "Erase personal data", "Set a hold", "Confirm contact"]) expect(control(label), label).toBeUndefined();
  });

  it("shows each link with its permission", async () => {
    await openProfile();
    expect(links("/admin/orders/")).toEqual(["/admin/orders/1"]);
    expect(links("/admin/manual-orders")).toEqual(["/admin/manual-orders?customer=aino"]);
  });
});

it("dates a review and the shop's reply from the night by the shop's clock (#987, #1002)", async () => {
  more.aino = { reviews: [{ id: "r1", rating: 5, originalText: "Good berries", displayText: null, status: "APPROVED", featured: false, verifiedBuyer: true, orderId: "1", createdAt: "2026-07-14T21:30:00.000Z", sellerReplyText: "Kiitos", sellerRepliedAt: "2026-12-28T23:40:00.000Z" }] };
  await openProfile();
  await press("Reviews 1");
  expect(text(".ui-customer-review")).toMatch(/15 Jul/);
  expect(text(".ui-customer-reply")).toMatch(/The shop replied 29 Dec/);
});

describe("orders by season", () => {
  it("shows seasons of one name apart, and orders of no season with their year (#487)", async () => {
    const season = profileOf(aino()).timelineBySeason[0];
    more.aino = { timelineBySeason: [
      { ...season, archivedAt: "2026-10-01" },
      { ...season, sharedSeasonId: "s2", startDate: "2026-05-01", endDate: "2026-05-31", fulfilledMl: 0, orders: [order("2", { status: "CANCELLED" })] },
      { ...season, sharedSeasonId: null, nameFi: null, nameEn: null, startDate: null, endDate: null, orders: [order("3", { fulfillmentDate: "2025-08-02" })] },
    ] };
    await openProfile();
    expect([...document.querySelectorAll(".ui-customer-season")].map((row) => clean(row.textContent))).toEqual([
      "Summer (Kesä) 1 Jun 2026 – 31 Aug 2026, archived1 order, 1 L handed over",
      "Summer (Kesä) 1 May 2026 – 31 May 20261 order, 0 L handed over",
      "No season 20251 order, 1 L handed over",
    ]);
  });

  it("opens a long season in steps, each order once (#756)", async () => {
    const many = Array.from({ length: 45 }, (_, index) => order(`L${index}`));
    more.aino = { orders: many, timelineBySeason: [{ ...profileOf(aino()).timelineBySeason[0], orderCount: 45, orders: many }] };
    await openProfile();
    expect(links("/admin/orders/")).toHaveLength(20);
    await press("Show 20 more (25 left)");
    await press("Show 5 more (5 left)");
    expect(links("/admin/orders/")).toEqual(many.map(({ id }) => `/admin/orders/${id}`));
    expect(text()).not.toContain("more (");
  });
});

describe("until when the data is kept (#1224)", () => {
  it.each([
    [{ on: "2028-08-02", because: "ORDER", from: "2026-08-02" }, "2 Aug 2028", "24 months after the last order"],
    [{ on: "2028-05-10", because: "ADDED", from: "2026-05-10" }, "10 May 2028", "24 months after the profile was added"],
    [{ on: "2029-02-01", because: "CONTACT", from: "2028-02-01" }, "1 Feb 2029", "12 months after the confirmed contact"],
    [{ on: "2029-06-30", because: "HOLD", from: null }, "30 Jun 2029", "The hold ends"],
  ] as const)("says the day and why: %j", async (dataEnd, day, why) => {
    more.aino = { dataEnd };
    await openProfile();
    const fact = [...document.querySelectorAll("dt")].find((term) => term.textContent === "Kept until")?.nextElementSibling;
    expect([clean(fact!.firstChild!.textContent), fact!.querySelector("small")!.textContent]).toEqual([day, why]);
  });

  it("says nothing while an order is open, or to people who may not keep data longer", async () => {
    more.aino = { dataEnd: null };
    await openProfile();
    expect(text()).not.toContain("Kept until");
    more.aino = {};
    await openProfile("aino", { ...everything, canRetain: false });
    expect(text()).not.toContain("Kept until");
  });
});

describe("the list of data that ends soon (#1225)", () => {
  const updated = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2028-04-10T09:00:00.000Z") });
    people = [person("aino", "Aino Laine", { notes: "Calls in the evening", marketingConsent: true, dataEnd: { on: "2028-06-18", because: "ORDER", from: "2026-06-18" } }, 3), person("mikko", "Mikko Koski", { dataEnd: { on: "2028-04-22", because: "ADDED", from: "2026-04-22" } }, 0), person("new", "Uusi Asiakas")];
    updated.mockReset();
    window.addEventListener("metsanilo:customers-updated", updated);
  });
  afterEach(() => window.removeEventListener("metsanilo:customers-updated", updated));

  it.each([
    [{ on: "2028-03-28", because: "ORDER", from: "2026-03-28" }, "Time is over", "The time is over. Keep this customer? Last order on 28 Mar 2026. The 24 months ended on 28 Mar."],
    [{ on: "2028-04-10", because: "ADDED", from: "2026-04-10" }, "Today", "Keep this customer? Added on 10 Apr 2026, and never ordered. The 24 months end on 10 Apr."],
    [{ on: "2028-04-11", because: "MESSAGE", from: "2026-04-11" }, "Tomorrow", "Keep this customer? Last message on 11 Apr 2026. The 24 months end on 11 Apr."],
    [{ on: "2028-05-10", because: "CONTACT", from: "2027-05-10" }, "In 30 days", "Keep this customer? Contact confirmed on 10 May 2027. The 12 months end on 10 May."],
    [{ on: "2028-07-03", because: "HOLD", from: null }, "In 12 weeks", "Keep this customer? The hold ends on 3 Jul."],
  ] as const)("says how long is left, and why: %j", async (dataEnd, left, why) => {
    aino().dataEnd = dataEnd;
    await openList("?view=ending&open=aino");
    expect(text(".ui-customer-end .ui-badge")).toBe(left);
    expect(text(".ui-list-preview")).toContain(why);
  });

  it("names the day of a cancelled order, which is no last order elsewhere", async () => {
    aino().metrics!.lastFulfillmentDate = null;
    await openList("?view=ending");
    const cells = (name: string) => [...document.querySelectorAll("tbody tr")].find((line) => line.textContent!.includes(name))!.querySelectorAll("td, th");
    expect(clean(cells("Aino Laine")[2].textContent)).toBe("18 Jun 2026");
    await openList();
    expect([...cells("Aino Laine")].map((cell) => cell.textContent)).toContain("None");
  });

  it("shows what helps to decide", async () => {
    await openList("?view=ending&open=aino");
    expect([...document.querySelectorAll(".ui-list-preview dl > div")].map((fact) => clean(fact.textContent))).toEqual(["Orders3", "In total1 L, 25 €", "OffersAgreed", "NoteCalls in the evening"]);
    expect(text(".ui-customer-latest")).toContain("Bilberry");
    expect(control("Open profile")!.getAttribute("href")).toBe("/admin/customers/aino");
    expect(text(".ui-list-preview")).not.toContain("New order");
  });

  it("keeps a customer after staff said how they reached them, and tells the menu", async () => {
    await openList("?view=ending&open=aino");
    await press("Keep 12 months");
    expect(text("[role=dialog]")).toContain("How did you reach them?");
    await press("Confirm contact");
    expect(writes).toEqual([{ request: "POST aino/contact-confirmation", body: { channel: "PHONE" } }]);
    expect(updated).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("?view=ending");
    expect(text()).not.toContain("Aino Laine");
    expect(text()).toContain("Mikko Koski");
  });

  it("holds the data only until a later day than now", async () => {
    await openList("?view=ending&open=aino");
    await press("Keep until another day");
    await type("Keep until", "2028-06-18");
    await type("Reason", "Dispute");
    await press("Set the hold");
    expect(text("[role=dialog]")).toContain("Choose a day after 18 Jun.");
    expect(writes).toEqual([]);
    await type("Keep until", "2029-01-31");
    await press("Set the hold");
    expect(writes).toEqual([{ request: "POST aino/retention-hold", body: { until: "2029-01-31T23:59:59.000Z", reason: "Dispute" } }]);
    expect(updated).toHaveBeenCalledOnce();
  });

  it("erases, and leaves the reason readable when a new order came first", async () => {
    await openList("?view=ending&open=aino");
    await press("Erase");
    instead["POST aino"] = refusal("CUSTOMER_HAS_OPEN_ORDERS", "This customer has open orders.");
    await press("Erase personal data");
    aino().dataEnd = null;
    expect(text("[role=alertdialog]")).toContain("Not erased. This customer has open orders.");
    expect(updated).not.toHaveBeenCalled();
    await press("Keep the data");
    expect(updated).toHaveBeenCalledOnce();
    expect(text()).not.toContain("Aino Laine");

    await openList("?view=ending&open=mikko");
    await press("Erase");
    await press("Erase personal data");
    expect(text()).toContain("Nothing to decide now");
    expect(updated).toHaveBeenCalledTimes(2);
  });

  it("waits with erasing until it is known what goes", async () => {
    instead["GET aino"] = refusal("INTERNAL_ERROR", "Failed", 500);
    await openList("?view=ending&open=aino");
    expect((control("Erase") as HTMLButtonElement).disabled).toBe(true);
    await press("Try again");
    expect((control("Erase") as HTMLButtonElement).disabled).toBe(false);
  });

  it("offers no erasing without the permission", async () => {
    await openList("?view=ending&open=aino", { ...everything, canErase: false });
    expect([control("Keep 12 months"), control("Erase")]).toEqual([expect.anything(), undefined]);
  });

  it("offers no erasing during a hold, and says why it was set", async () => {
    Object.assign(aino(), { retentionHoldUntil: "2028-06-18T23:59:59.000Z", retentionHoldReason: "Dispute about an order", dataEnd: { on: "2028-06-18", because: "HOLD", from: null } });
    await openList("?view=ending&open=aino");
    expect(control("Erase")).toBeUndefined();
    expect(text(".ui-list-preview")).toContain("To erase before 18 Jun, release the hold in the profile.");
    expect(text(".ui-list-preview")).toContain("Dispute about an order");
  });

  it("shows the usual preview for somebody who is not in the list any more", async () => {
    await openList("?view=ending&open=new");
    expect(control("Keep 12 months")).toBeUndefined();
    expect(control("New order")).toBeDefined();
  });

  it("leads there from All on a phone, and opens the panel instead of the profile", async () => {
    phone = true;
    await openList();
    await press("The data of 2 customers ends soon");
    expect(window.location.search).toBe("?view=ending");
    expect(text(".ui-customer-phone-row .ui-customer-end")).toBe("In 10 weeks18 Jun");
    expect(links("/admin/customers/aino")).toEqual([]);
    aino().dataEnd = null;
    await openList();
    expect(control("The data of 1 customer ends soon")).toBeDefined();
  });

  it("shows neither the view nor the line to people who may not keep data longer", async () => {
    phone = true;
    await openList("?view=ending", { ...everything, canRetain: false });
    expect(text()).not.toMatch(/data ends|ends soon/i);
    expect(text()).toContain("Uusi Asiakas");
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes("ending"))).toEqual([]);
  });
});

describe("erasing personal data (#818, #819, #908)", () => {
  it("says what stands in the way in place of the button", async () => {
    aino().retentionHoldUntil = "2099-01-01T23:59:59.000Z";
    more.aino = { orders: [order("1"), order("late", { status: "READY", fulfillmentDate: "2026-09-02" }), order("early", { status: "NEW", fulfillmentDate: "2026-09-01" })] };
    await openProfile();
    expect(control("Erase personal data")).toBeUndefined();
    expect(text()).toContain("There is a hold until 1 Jan 2099. Release it first.");
    expect(text()).toContain("2 orders are still open.");
    expect(control("Open the first order")!.getAttribute("href")).toBe("/admin/orders/early");
  });

  it("offers it after the hold ran out, says what stays, and then shows that it is done", async () => {
    aino().retentionHoldUntil = "2020-01-01T23:59:59.000Z";
    more.aino = { erasableReviewCount: 2, erasablePlaces: { all: 3, otherNumber: 1 } };
    await openProfile();
    await press("Erase personal data");
    expect(text("[role=alertdialog]")).toContain("Name on 2 reviews");
    expect(text("[role=alertdialog]")).toContain("Read the reviews first. They may mention a name.");
    // A place linked to the conversation can be another person's (#1207).
    expect(text("[role=alertdialog]")).toContain("3 places on the waiting list");
    expect(text("[role=alertdialog]")).toContain("1 place on the waiting list is linked to this customer’s conversation but has another phone number, so it may be for somebody else.");
    await press("Erase personal data");
    expect(writes).toEqual([{ request: "POST aino", body: {} }]);
    expect(text(".ui-toast")).toBe("Personal data erased");
    expect(control("Erase personal data")).toBeUndefined();
    expect(text()).toContain("Orders and totals are kept for your reports.");
    expect(text()).not.toContain("ANONYMIZED-");
  });

  it.each([[undefined, null], [0, null], [1, "1 conversation in the inbox"], [3, "3 conversations in the inbox"]])("names the conversations that go too, when there are some: %s (#1401)", async (erasableConversationCount, line) => {
    more.aino = { erasableConversationCount };
    await openProfile();
    await press("Erase personal data");
    expect([...document.querySelectorAll("[role=alertdialog] li")].map((item) => item.textContent).find((item) => item?.includes("conversation")) ?? null).toBe(line);
  });

  it.each([[undefined, null], [0, null], [1, "Private link of 1 order"], [3, "Private link of 3 orders"]])("names the private order links that go too, when there are some: %s (#1479)", async (erasableOrderLinkCount, line) => {
    more.aino = { erasableOrderLinkCount };
    await openProfile();
    await press("Erase personal data");
    expect([...document.querySelectorAll("[role=alertdialog] li")].map((item) => item.textContent).find((item) => item?.includes("link")) ?? null).toBe(line);
  });

  it("keeps the dialog with the reason when the server refuses", async () => {
    await openProfile();
    await press("Erase personal data");
    instead["POST aino"] = refusal("CUSTOMER_HAS_OPEN_ORDERS", "This customer has open orders.");
    await press("Erase personal data");
    expect(text("[role=alertdialog]")).toContain("Not erased. This customer has open orders.");
  });
});

it.each([false, true])("shows who else orders, and whose order it was (#1175), on a phone: %s", async (onPhone) => {
  phone = onPhone;
  aino().secondNames = ["Sari Laine", "Olli Laine"];
  const orders = [order("1", { customerName: "Sari Laine" }), order("2", { customerName: "aino laine" })];
  more.aino = { orders, timelineBySeason: [{ ...profileOf(aino()).timelineBySeason[0], orders }] };
  await openProfile();
  expect([...document.querySelectorAll("dt")].filter((item) => item.textContent === "Also orders").map((item) => item.nextElementSibling!.textContent)).toEqual(["Sari Laine, Olli Laine"]);
  expect([...document.querySelectorAll("dt")].filter((item) => item.textContent === "Phone").map((item) => item.nextElementSibling!.textContent)).toEqual([expect.stringMatching(/^\+358 40 123 4567/)]);
  expect([...document.querySelectorAll(".ui-customer-by")].map((item) => item.textContent)).toEqual(["Sari Laine"]);
  await press("Erase personal data");
  expect(text("[role=alertdialog]")).toContain("The 2 names under “Also orders”");
});

it("says in the list which second name the search found (#1175)", async () => {
  aino().secondNames = ["Sari Laine", "Olli Niemi"];
  await openList("?q=sari");
  expect(text("tbody")).toContain("Also orders: Sari Laine");
  expect(text("tbody")).not.toContain("Olli");
  await openList("?q=laine");
  expect(text("tbody")).not.toContain("Also orders");
});

it("on a phone moves the focus to the name when a link opens the preview, so no label covers it (#1346)", async () => {
  phone = true;
  await openList("?open=aino");
  expect(document.activeElement?.closest(".ui-list-preview")).not.toBeNull();
  // The browser shows the label of a button that gets the focus before anybody tapped.
  expect(document.activeElement?.closest(".ui-tooltip-anchor")).toBeNull();
  expect(document.activeElement?.textContent).toBe("Aino Laine");
});

it("on a phone opens the profile from the list, and compares duplicates in the preview", async () => {
  phone = true;
  makeDuplicates();
  await openList();
  expect(links("/admin/customers/")).toEqual(["/admin/customers/aino", "/admin/customers/other"]);
  await press("2 profiles may be one person");
  expect(window.location.search).toBe("?view=duplicates");
  await openList("?view=duplicates&open=aino");
  await type("Why do they belong", "Same phone");
  await tick("One person");
  await press("Join profiles");
  expect(writes[0]).toMatchObject({ request: "PATCH aino", body: { duplicateId: "other" } });
});

describe("the Review column (#1219)", () => {
  const history = (orders: Array<OrderItem & { customerLink?: CustomerLink }>): Partial<CustomerProfile> => ({ orders, timelineBySeason: [{ sharedSeasonId: "s1", nameFi: "Kesä", nameEn: "Summer", startDate: "2026-06-01", endDate: "2026-08-31", archivedAt: null, orderCount: orders.length, fulfilledMl: 1000, orders }] });
  const asked = linkOf({ link: { state: "OPEN", path: "/fi/order/secret", endsAt: "2026-11-02T22:00:00.000Z", reviewAskedAt: "2026-08-02T10:00:00.000Z", formClosed: false } });
  const rows = () => [
    { ...order("1"), customerLink: linkOf() }, { ...order("2"), customerLink: asked },
    { ...order("3"), customerLink: linkOf({ review: { id: "r", rating: 4, status: "APPROVED" }, cannotAsk: "HAS_REVIEW" }) },
    { ...order("4", { status: "READY" }), customerLink: linkOf({ cannotAsk: "NOT_HANDED_OVER" }) },
    { ...order("5", { status: "NO_SHOW" }), customerLink: linkOf({ cannotAsk: "NOT_HANDED_OVER" }) },
    { ...order("6", { status: "REFUNDED" }), customerLink: linkOf({ cannotAsk: "REFUNDED" }) },
  ];
  const cells = () => [...document.querySelectorAll(".ui-customer-orders tbody tr:not(.ui-customer-season)")].map((row) => clean(shownText(row.children[4])));

  it("shows the review of each order, or the button that asks for one", async () => {
    more.aino = history(rows());
    await openProfile();
    expect(text(".ui-customer-orders thead")).toContain("Review");
    expect(cells()).toEqual(["Ask for a review", "Ask again", expect.stringContaining("Published"), "After the handover", "", ""]);
  });

  it("has no button without the permission, and no column when there is nothing to show", async () => {
    more.aino = history(rows());
    await openProfile("aino", { ...everything, canAskForReview: false });
    expect(cells()).toEqual(["", "", expect.stringContaining("Published"), "After the handover", "", ""]);
    more.aino = history(rows().map((row) => ({ ...row, customerLink: linkOf({ cannotAsk: "PAGE_OFF" }) })));
    await act(async () => root.unmount());
    root = createRoot(container);
    await openProfile();
    expect(text(".ui-customer-orders thead")).not.toContain("Review");
  });

  it.each([["a computer", false], ["a phone", true]])("opens the message of that order on %s, and shows afterwards that somebody asked", async (_place, onPhone) => {
    phone = onPhone;
    const first = rows()[0];
    more.aino = history([first]);
    await openProfile();
    const { id, publicReference } = first;
    const detail = { order: { ...first, locale: "fi", customerName: "Aino Laine", mobile: "+358405550116", productNameFi: "Mustikka", fulfillmentMethod: "PICKUP" }, customerLink: linkOf({ link: { ...asked.link, reviewAskedAt: null } as CustomerLink["link"] }) };
    instead[`GET api/admin/orders/${id}`] = Response.json({ data: detail });
    await press(`Ask for a review, ${publicReference}`);
    expect(text("[role=dialog]")).toContain("To Aino Laine");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    instead[`POST api/admin/orders/${id}/link`] = Response.json({ data: asked });
    more.aino = history([{ ...first, customerLink: asked }]);
    await press("Copy the message");
    expect(writes).toEqual([{ request: `POST api/admin/orders/${id}/link`, body: { askForReview: true } }]);
    expect(control(`Ask again, ${publicReference}`)).toBeDefined();
  });
});
