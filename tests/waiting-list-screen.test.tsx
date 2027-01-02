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
  return { useRouter: () => router, useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/waiting-list" };
});

import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { orderDay } from "@/app/admin/orders/list/order-presentation";
import { setShopLocation, shopToday } from "@/app/admin/shared/shop-location";
import { addCalendarDays } from "@/lib/calendar-date";
import type { Place } from "@/app/admin/waiting-list/waiting-list-requests";
import type { WaitingPermissions } from "@/app/admin/waiting-list/waiting-presentation";
import { WaitingListWorkspace } from "@/app/admin/waiting-list/waiting-list-workspace";
import type { PlaceConversation } from "@/domain/inbox/views";
import { WAITING_LIST_VIEWS } from "@/domain/waiting-list-values";
import { PORI } from "./shop-location-setup";
import { shownText } from "./shown-text";

/** The screen writes a day of this year without the year. */
const YEAR = shopToday().slice(0, 4);
const everything: WaitingPermissions = { canWrite: true, canCreateOrders: true, canReadOrders: true, canReadCustomers: true, canReply: true };
const talk = (values: Partial<PlaceConversation> = {}): PlaceConversation => ({ id: "talk", state: "ANSWERED", waits: false, lastMessageId: "m1", closed: null, asked: null, ...values });
const products = [{ id: "blue", nameFi: "Mustikka", nameEn: "Bilberry", color: "blue" as const }];
const formProducts = [{ product: { id: "blue", nameEn: "Bilberry", color: "blue" as const, active: true }, packages: [{ id: "five", labelEn: "5 L", volumeMl: 5000, priceCents: 2000, active: true }] }];

const place = (id: string, name: string, values: Partial<Place> = {}): Place => ({
  id, version: 1, view: "to_contact", productId: "blue", productName: { fi: "Mustikka", en: "Bilberry" }, packageId: "ten", packageLabel: { fi: "10 l", en: "10 L" }, quantity: 1, wantedMl: 10000, priceCents: 4700,
  fulfillmentDate: `${YEAR}-08-06`, suggestedDate: null, name, phone: "+358405550132", language: "en", source: "WEBSITE", place: 2, fits: true, dayOpen: true, dayClosedBecause: null, freeMl: 10000,
  passedOver: [{ id: "timo", name: "Timo Esimerkki", wantedMl: 20000 }], askedAt: null, askedVia: null, askedOtherDay: false, noAnswerAt: null, noAnswerDue: false, archivedAt: null, orderId: null,
  createdAt: `${YEAR}-08-03T08:32:00.000Z`, deletesOn: null, savedCustomerId: null, ...values,
});

let container: HTMLDivElement;
let root: Root;
let places: Place[];
let writes: Array<{ request: string; body: Record<string, unknown> }>;
/** Answers instead of the server, by "METHOD path after waiting-list/". Used once. */
let instead: Record<string, Response>;
const refusal = (code: string, message = "Refused", status = 409) => Response.json({ code, message }, { status });

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  if (url.pathname.startsWith("/api/admin/inbox/")) {
    writes.push({ request: `${init?.method} ${url.pathname.replace("/api/admin/", "")}`, body: JSON.parse(String(init?.body)) });
    const answer = instead.ask;
    delete instead.ask;
    return answer ?? Response.json({ data: { message: { id: "asked" } } }, { status: 201 });
  }
  if (!url.pathname.startsWith("/api/admin/waiting-list")) return Response.json({ data: {} });
  const path = url.pathname.replace("/api/admin/waiting-list", "").slice(1);
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (method !== "GET") writes.push({ request: `${method} ${path}`, body });
  const planned = instead[`${method} ${path}`];
  if (planned) { delete instead[`${method} ${path}`]; return planned; }
  if (method === "GET" && !path) {
    const items = places.filter(({ view }) => view === (url.searchParams.get("view") ?? "to_contact"));
    return Response.json({ data: { items, total: items.length, summary: Object.fromEntries(WAITING_LIST_VIEWS.map((view) => [view, places.filter((one) => one.view === view).length])) } });
  }
  const found = places.find(({ id }) => id === path.split("/")[0]);
  if (!found) return refusal("NOT_FOUND", "Place in line not found", 404);
  if (method === "GET") return Response.json({ data: found });
  if (body.expectedVersion !== found.version) return refusal("STALE_VERSION");
  if (method === "DELETE") { places = places.filter((one) => one !== found); return Response.json({ data: { deleted: true, id: found.id } }); }
  const action = body.action;
  Object.assign(found, { version: found.version + 1 },
    action === "ASKED" ? { view: "contacted", askedAt: `${YEAR}-08-04T06:15:00.000Z`, askedVia: body.via, askedOtherDay: body.otherDay === true }
    : action === "KEEP_WAITING" ? { view: "to_contact", askedAt: null, askedVia: null }
    : action === "ARCHIVE" ? { view: "archive", archivedAt: `${YEAR}-08-04T06:15:00.000Z` } : {});
  return Response.json({ data: { ...found } });
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
const shell = (screen: ReactNode) => createElement("div", null, createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }), screen, createElement(AdminToastRegion));
async function openList(query = "", permissions = everything, offInShop = false) {
  window.history.replaceState(null, "", `/admin/waiting-list${query}`);
  await act(async () => root.render(shell(createElement(WaitingListWorkspace, { products, formProducts, permissions, offInShop }))));
  await settle();
}
const clean = (text: string | null) => (text ?? "").replace(/ /g, " ");
const text = (selector?: string) => { const element = selector ? document.querySelector(selector) : document.body; return element ? clean(shownText(element)) : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].findLast((item) => clean(item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
async function type(label: string, value: string) {
  const found = [...document.querySelectorAll("label")].findLast((item) => clean(shownText(item)).startsWith(label));
  const input = document.getElementById(found!.htmlFor) as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const stayHere = (event: Event) => { if ((event.target as Element).closest("a")) event.preventDefault(); };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  writes = []; instead = {};
  places = [place("kaisa", "Kaisa Esimerkki"), place("timo", "Timo Esimerkki", { view: "waiting", place: 1, fits: false, freeMl: 0, wantedMl: 20000, passedOver: [] })];
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  // A link to the phone's own app would leave the page.
  document.addEventListener("click", stayHere);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  document.removeEventListener("click", stayHere);
  await act(async () => root.unmount());
  setShopLocation(PORI);
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the waiting list (#1197)", () => {
  it("writes in one click: the text message opens with the ready words and saves the question, and Undo takes it back", async () => {
    await openList("?open=kaisa");
    expect(text(".ui-list-preview")).toContain("Bilberry is free on 6 Aug. Ask if Kaisa still wants it.");
    expect(text(".ui-list-preview")).toContain("Timo Esimerkki is before, but wants 20 L.");
    expect(control("Make the order")?.getAttribute("href")).toBe("/admin/manual-orders?waiting=kaisa");
    await press("Write");
    const message = document.querySelector<HTMLTextAreaElement>(".ui-dialog textarea")!;
    expect(message.value).toMatch(/^Hello Kaisa! We now have Bilberry 10 l free on .+ 6 August\./);
    const sms = control("Text message")!;
    expect(sms.getAttribute("href")).toMatch(/^sms:\+358405550132\?&body=Hello%20Kaisa/);
    await press("Text message");
    expect(writes).toEqual([{ request: "PATCH kaisa", body: { action: "ASKED", expectedVersion: 1, via: "TEXT", otherDay: false } }]);
    expect(document.querySelector(".ui-dialog")).toBeNull();
    expect(text(".ui-toast-region")).toContain("Saved: Kaisa was asked");
    await press("Undo");
    expect(writes.at(-1)).toEqual({ request: "PATCH kaisa", body: { action: "KEEP_WAITING", expectedVersion: 2 } });
  });

  it("offers a call to a landline, never a text message or WhatsApp, and saves the question as its own step (#1211)", async () => {
    places = [place("olavi", "Olavi Heino", { phone: "+35825550170" })];
    await openList("?open=olavi");
    await press("Write");
    const ways = () => [...document.querySelectorAll('.ui-dialog-actions :is(a, button), .ui-dialog .ui-contact-ways :is(a, button)')].map((item) => shownText(item)).filter((label) => label !== "Cancel");
    expect(text(".ui-dialog")).toContain("+358 25 550 170 is a landline");
    expect(control("Text message")).toBeUndefined();
    expect(control("WhatsApp")).toBeUndefined();
    expect(control("Copy the message")).toBeUndefined();
    expect(ways()).toEqual(["Mark as asked by phone", "Call"]);
    expect(control("Call")?.getAttribute("href")).toBe("tel:+35825550170");
    await press("Call");
    expect(writes).toEqual([]);
    await press("Mark as asked by phone");
    expect(writes).toEqual([{ request: "PATCH olavi", body: { action: "ASKED", expectedVersion: 1, via: "PHONE", otherDay: false } }]);
    expect(document.querySelector(".ui-dialog")).toBeNull();
    expect(text(".ui-toast-region")).toContain("Saved: Olavi was asked");
    await press("Undo");
    expect(writes.at(-1)).toEqual({ request: "PATCH olavi", body: { action: "KEEP_WAITING", expectedVersion: 2 } });
  });

  it("never offers to mark a landline as asked by text message or WhatsApp (#1376)", async () => {
    places = [place("olavi", "Olavi Heino", { phone: "+35825550170" })];
    await openList("?open=olavi");
    await press("More actions for Olavi Heino");
    expect(control("Mark as asked by phone")).toBeDefined();
    expect(control("Mark as asked by text message")).toBeUndefined();
    expect(control("Mark as asked by whatsapp")).toBeUndefined();
  });

  it("says on the list that the shop offers no waiting list while it is off in Settings (#1376)", async () => {
    const said = "The waiting list is off in the shop.";
    await openList();
    expect(text()).not.toContain(said);
    await act(async () => root.render(null));
    await openList("", { ...everything, canWrite: false }, true);
    expect(text()).toContain(said);
    expect(text()).toContain("You can look, but not change the waiting list.");
    expect(text()).not.toContain("you can still add people");
  });

  it("takes the number with its country, and says what is wrong with a number that is refused (#1376)", async () => {
    await openList();
    await press("Add to the list");
    expect(control("Country code: Finland, +358")).toBeDefined();
    instead["POST "] = Response.json({ code: "VALIDATION_ERROR", message: "Invalid phone number", fieldErrors: { mobile: "PHONE_TOO_SHORT" } }, { status: 422 });
    await type("Name", "Liisa Esimerkki");
    await type("Mobile number", "040 12");
    await press("Add to the list");
    expect(writes).toEqual([expect.objectContaining({ body: expect.objectContaining({ phone: "040 12" }) })]);
    expect(text(".ui-dialog")).toContain("The number is too short. Please check it.");
  });

  it("signs the ready message with the shop's phone number (#1376)", async () => {
    setShopLocation({ ...PORI, phone: "+358409990000" });
    await openList("?open=kaisa");
    await press("Write");
    expect(document.querySelector<HTMLTextAreaElement>(".ui-dialog textarea")!.value).toMatch(/\nBest regards, Metsänilo\n\+358 40 999 0000$/);
  });

  it("shows only the day of a question from an earlier day in the list (#1376)", async () => {
    const day = addCalendarDays(shopToday(), -3);
    places = [place("kaisa", "Kaisa Esimerkki", { view: "contacted", askedAt: `${day}T06:15:00.000Z`, askedVia: "TEXT" })];
    await openList("?view=contacted&open=kaisa");
    const said = `Asked ${orderDay(day, { names: false })}`;
    expect(text("table .ui-badge")).toBe(said);
    expect(text(".ui-list-preview")).toMatch(new RegExp(`Asked at ${orderDay(day, { names: false })}, \\d\\d\\.15, by text message\\.`));
  });

  it("shows the day found for any new day apart from the wish, and writes about it (#1209)", async () => {
    places = [place("aino", "Aino Esimerkki", { fulfillmentDate: null, suggestedDate: `${YEAR}-08-07` })];
    await openList("?open=aino");
    expect(text(".ui-list-preview")).toContain("Bilberry is free on 7 Aug.");
    expect(text(".ui-list-preview dl")).toMatch(/DayAny new daySuggested day.*7 Aug/);
    expect(text("table")).toMatch(/7 Aug.*Suggested day/);
    await press("Write");
    expect(document.querySelector<HTMLTextAreaElement>(".ui-dialog textarea")!.value).toMatch(/^Hello Aino! We now have Bilberry 10 l free on .+ 7 August\./);
  });

  it("never calls a day full or closed for somebody without one, and offers no day while none fits (#1209)", async () => {
    places = [place("aino", "Aino Esimerkki", { view: "waiting", fulfillmentDate: null, fits: false, dayOpen: false, freeMl: 0, passedOver: [] })];
    await openList("?view=waiting&open=aino");
    const preview = text(".ui-list-preview");
    expect(preview).toContain("Aino waits for any new day, and moves to “To contact” when a day has 10 L free.");
    expect(preview).toContain("no day yet");
    expect(preview).not.toMatch(/closed|full/i);
    expect(control("Offer another day")).toBeUndefined();
    expect(control("Archive")).toBeDefined();
  });

  it("says so in the preview when the question was not saved, though the message opened", async () => {
    instead["PATCH kaisa"] = refusal("STALE_VERSION");
    await openList("?open=kaisa");
    await press("Write");
    await press("WhatsApp");
    expect(writes).toEqual([{ request: "PATCH kaisa", body: { action: "ASKED", expectedVersion: 1, via: "WHATSAPP", otherDay: false } }]);
    expect(text(".ui-list-preview")).toContain("Not saved as asked. Somebody else changed this place in line. Look at it again.");
  });

  it("lets a reader look without buttons that change anything", async () => {
    await openList("?open=kaisa", { ...everything, canWrite: false, canCreateOrders: false });
    expect(text()).toContain("You can look, but not change the waiting list.");
    for (const label of ["Write", "Make the order", "Archive", "Add to the list"]) expect(control(label), label).toBeUndefined();
    expect(text(".ui-list-preview")).toContain("Bilberry is free on 6 Aug.");
  });

  it("deletes from the Archive only with a reason, and warns against names in it", async () => {
    places[0] = place("kaisa", "Kaisa Esimerkki", { view: "archive", archivedAt: `${YEAR}-08-04T06:15:00.000Z`, place: null, deletesOn: `${YEAR}-08-11` });
    await openList("?view=archive&open=kaisa");
    expect(text(".ui-list-preview")).toContain("Archived without an order. This record is deleted on 11 Aug.");
    await press("Delete now");
    expect(text(".ui-dialog")).toContain("Do not write names or phone numbers here. The reason stays in the audit log.");
    await press("Delete now");
    expect(writes).toEqual([]);
    expect(text(".ui-dialog")).toContain("Write a short reason.");
    await type("Reason", "Asked to be removed");
    await press("Delete now");
    expect(writes).toEqual([{ request: "DELETE kaisa", body: { expectedVersion: 1, reason: "Asked to be removed" } }]);
    expect(text(".ui-toast-region")).toContain("Deleted");
  });

  it("archives with Undo, and shows a conflict in the preview instead of a toast", async () => {
    await openList("?open=kaisa");
    await press("Archive");
    expect(writes).toEqual([{ request: "PATCH kaisa", body: { action: "ARCHIVE", expectedVersion: 1 } }]);
    expect(text(".ui-toast-region")).toContain("Kaisa is in the Archive");
    expect(control("Undo")).toBeDefined();
    instead["PATCH timo"] = refusal("STALE_VERSION");
    await act(async () => window.history.replaceState(null, "", "/admin/waiting-list?view=waiting&open=timo"));
    await settle();
    await press("Archive");
    expect(text(".ui-list-preview")).toContain("Not saved. Somebody else changed this place in line. Look at it again.");
  });

  it("offers Put back only for a place staff archived whose day has not passed", async () => {
    const yesterday = addCalendarDays(shopToday(), -1);
    places = [
      place("archived", "Kaisa Esimerkki", { view: "archive", archivedAt: `${YEAR}-08-04T06:15:00.000Z`, fulfillmentDate: addCalendarDays(shopToday(), 3), place: null }),
      place("passed", "Timo Esimerkki", { view: "archive", archivedAt: null, fulfillmentDate: yesterday, place: null }),
      place("archived-passed", "Liisa Esimerkki", { view: "archive", archivedAt: `${YEAR}-08-04T06:15:00.000Z`, fulfillmentDate: yesterday, place: null }),
    ];
    for (const [id, shown] of [["archived", true], ["passed", false], ["archived-passed", false]] as const) {
      await openList(`?view=archive&open=${id}`);
      expect(!!control("Put back"), id).toBe(shown);
      await press(`More actions for ${places.find((one) => one.id === id)!.name}`);
      expect(text("[role=menu]").includes("Put back"), id).toBe(false);
      await act(async () => root.unmount());
      root = createRoot(container);
    }
    await openList("?view=archive");
    await press("More actions for Kaisa Esimerkki");
    expect(text("[role=menu]")).toContain("Put back");
  });

  it("keeps what an asked person was asked about, and gives no Undo that would take the first question back", async () => {
    places = [place("helmi", "Helmi Esimerkki", { view: "contacted", askedAt: `${YEAR}-08-04T06:15:00.000Z`, askedVia: "TEXT", askedOtherDay: true, fits: false })];
    await openList("?view=contacted&open=helmi");
    await press("More actions for Helmi Esimerkki");
    await press("Mark as asked by phone");
    expect(writes).toEqual([{ request: "PATCH helmi", body: { action: "ASKED", expectedVersion: 1, via: "PHONE", otherDay: true } }]);
    expect(text(".ui-toast-region")).toContain("Saved: Helmi was asked");
    expect(control("Undo")).toBeUndefined();
  });
});

describe("the conversation of a place (#1207)", () => {
  const part = () => text('[aria-label="Conversation"]');
  it("is left out when there is none, and links or refuses one with the same number", async () => {
    places = [place("kaisa", "Kaisa Esimerkki")];
    await openList("?open=kaisa");
    expect(part()).toBe("");
    places[0].conversation = { linked: null, suggested: talk({ state: "WAITS" }) };
    await act(async () => root.unmount());
    root = createRoot(container);
    await openList("?open=kaisa");
    expect(part()).toContain("Same number as a conversation.");
    expect((control("Open conversation") as HTMLAnchorElement).getAttribute("href")).toBe("/admin/inbox?open=talk");
    await press("Same person");
    expect(writes.at(-1)).toEqual({ request: "PATCH kaisa", body: { action: "LINK", expectedVersion: 1, conversationId: "talk" } });
    await press("Somebody else");
    expect(writes.at(-1)!.body).toMatchObject({ action: "REFUSE_LINK", conversationId: "talk" });
    await press("Undo");
    expect(writes.at(-1)!.body).toEqual({ action: "UNDO_LINK", expectedVersion: 3 });
  });

  it("says where a linked one is, and only somebody who answers in the inbox unlinks it", async () => {
    places = [place("kaisa", "Kaisa Esimerkki", { conversation: { linked: talk({ state: "WAITS" }), suggested: null } })];
    await openList("?open=kaisa", { ...everything, canReply: false });
    expect(part()).toContain("Waits for your reply");
    expect(control("Unlink")).toBeUndefined();
    await openList("?open=kaisa");
    await press("Unlink");
    expect(writes.at(-1)!.body).toEqual({ action: "UNLINK", expectedVersion: 1 });
  });

  const linked = (values: Partial<PlaceConversation> = {}, more: Partial<Place> = {}) => { places = [place("kaisa", "Kaisa Esimerkki", { conversation: { linked: talk(values), suggested: null }, ...more })]; };
  const dialog = () => text('[role="dialog"]');

  it("asks in the chat, and trying again after a lost answer uses the same key", async () => {
    linked();
    await openList("?open=kaisa");
    await press("Write");
    expect(dialog()).toContain("Kaisa has a chat with us, so you can ask there. The answer then comes to the inbox.");
    instead.ask = new Response("", { status: 502 });
    await press("Send in the chat");
    expect(dialog()).toContain("It is not known if the message was sent. Trying again sends it only once.");
    await press("Send in the chat");
    const asks = writes.filter(({ request }) => request === "POST inbox/conversations/talk/messages").map(({ body }) => body);
    expect(asks).toHaveLength(2);
    expect(asks[1]).toEqual(asks[0]);
    expect(asks[0]).toMatchObject({ lastSeenMessageId: "m1", waitingEntry: { id: "kaisa", expectedVersion: 1, otherDay: false } });
    expect(text(".ui-toast-region")).toContain("Sent. Kaisa is marked as asked.");
    expect(dialog()).toBe("");
  });

  it("sends staff to a question that waits before they ask, and says why nobody can be asked there", async () => {
    const ways = () => ["Send in the chat", "Open conversation", "Text message", "WhatsApp"].filter((label) => [...document.querySelectorAll('[role="dialog"] :is(a, button)')].some((item) => shownText(item) === label));
    for (const [values, words, offered] of [
      [{ waits: true, state: "WAITS" }, "Kaisa wrote and waits for an answer. Read it before you ask.", ["Open conversation", "Text message", "WhatsApp"]],
      [{ closed: "OFF" }, "Customers cannot write in the chat now, so Kaisa could not answer there.", ["Text message", "WhatsApp"]],
      [{ closed: "NOT_OPEN" }, "The chat no longer opens on Kaisa’s device", ["Text message", "WhatsApp"]],
      [{ closed: "BLOCKED" }, "Kaisa is blocked in the inbox", ["Text message", "WhatsApp"]],
    ] as const) {
      linked(values);
      await act(async () => root.unmount());
      root = createRoot(container);
      await openList("?open=kaisa");
      await press("Write");
      expect(dialog()).toContain(words);
      expect(ways()).toEqual(offered);
      await press("Cancel");
    }
    // Without the right to answer it is the phone's own message, as before.
    linked();
    await act(async () => root.unmount());
    root = createRoot(container);
    await openList("?open=kaisa", { ...everything, canReply: false });
    await press("Write");
    expect(ways()).toEqual(["Text message", "WhatsApp"]);
    expect(dialog()).toContain("It opens in your own phone");
  });

  it("says what became of a question in the chat, by what the person may know", async () => {
    const askedAt = `${YEAR}-08-04T06:15:00.000Z`;
    const asked = { view: "contacted", askedAt, askedVia: "CHAT" } as const;
    const note = async (values: Partial<PlaceConversation> | null, more: Partial<Place> = {}) => {
      linked(values ?? {}, { ...asked, ...more });
      if (!values) delete places[0].conversation;
      await act(async () => root.unmount());
      root = createRoot(container);
      await openList("?view=contacted&open=kaisa");
      return text(".ui-list-preview .ui-note");
    };
    expect(await note({ asked: "NOT_SEEN" })).toMatch(/^Asked at .*, in the chat\. Not seen yet\. The answer comes to the inbox\./);
    expect(text("table")).toContain("Website chat");
    expect(await note({ asked: "SEEN", closed: "OFF" })).toContain("Seen. Kaisa cannot answer in the chat now, only call.");
    expect(await note({ asked: "SEEN" }, { noAnswerDue: true })).toContain("Two hours have passed. Press “No answer”");
    expect(control("No answer")).toBeDefined();
    // An answer wins over the two hours.
    expect(await note({ asked: "ANSWERED" }, { noAnswerDue: true })).toBe("Kaisa has answered. Read it in the inbox.");
    expect(control("No answer")).toBeUndefined();
    expect(await note(null, { noAnswerDue: true })).toContain("Ask a colleague who can read the inbox if Kaisa has answered.");
  });
});
