// @vitest-environment happy-dom
import { act, createElement } from "react";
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
  return { useRouter: () => router, useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/inbox" };
});

import type { ConversationDetail, Message, OrderToLink } from "@/app/admin/inbox/inbox-requests";
import type { Place } from "@/app/admin/waiting-list/waiting-list-requests";
import { InboxWorkspace } from "@/app/admin/inbox/inbox-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import type { PlaceConversation } from "@/domain/inbox/views";
import { INBOX_VIEWS } from "@/domain/inbox/inbox-values";
import { readInboxDraft, saveInboxDraft } from "@/lib/browser-storage";
import "./shop-location-setup";
import { shownText } from "./shown-text";

// Made-up people and numbers.
const me = { id: "laura", name: "Laura" };
const NOW = "2027-01-07T10:00:00.000Z";
const at = (minutesAgo: number) => new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString();
const message = (id: string, minutesAgo: number, values: Partial<Message> = {}): Message => ({ id, direction: "IN", type: "TEXT", body: `Text ${id}`, sentAt: at(minutesAgo), createdAt: at(minutesAgo), sender: null, status: "RECEIVED", errorCode: null, attachments: [], ...values });
const answerOf = (id: string, sender: string, body: string) => message(id, 0, { direction: "OUT", sender, body, status: "SENT" });
type Talk = { detail: ConversationDetail; messages: Message[] };
const talk = (id: string, name: string, values: Partial<ConversationDetail> = {}): Talk => ({
  messages: [message(`${id}-1`, 185, { body: `Hei, ${name} kysyy` })],
  detail: {
    id, version: 1, channel: "WEB_CHAT", name, preview: { kind: "TEXT", text: `Hei, ${name} kysyy`, from: "CUSTOMER", sender: null }, status: "OPEN", waitingSince: at(185), snoozedUntil: null, lastMessageAt: at(185),
    assignee: null, unread: 1, answerNotSeen: false, lateSince: null, blocked: false, customerLink: { status: "LINKED", checked: false, customerId: `c-${id}`, nameFits: true },
    contact: { id: `contact-${id}`, version: 1, name, phone: "+358405550131", blocked: false }, reply: { allowed: true, until: null },
    pickup: { fi: { name: "Kauppatori", address: "Pori", instructions: "", time: "20:00" }, en: { name: "Market square", address: "Pori", instructions: "", time: "20:00" } },
    customer: { id: `c-${id}`, name, phone: "+358405550131", language: "fi", note: null }, question: null, suggestedCustomers: 0, openOrders: [], linkedOrders: [], language: null, ...values,
  },
});

const anOrder = (id: string, publicReference: string): OrderToLink => ({ id, publicReference, status: "CONFIRMED", fulfillmentDate: "2027-08-12", fulfillmentMethod: "PICKUP", productName: "Bilberry", volumeMl: 5000, customerName: "Mikko Koski" });

const aPlace = (id: string, name: string, values: Partial<Place> = {}): Place => ({
  id, version: 7, view: "to_contact", productId: "blue", productName: { fi: "Mustikka", en: "Bilberry" }, packageId: "ten", packageLabel: { fi: "10 l", en: "10 L" }, quantity: 1, wantedMl: 10000, priceCents: 4700,
  fulfillmentDate: "2027-08-06", suggestedDate: null, name, phone: "+358405550131", language: "fi", source: "WEBSITE", place: 2, fits: true, dayOpen: true, dayClosedBecause: null, freeMl: 10000, passedOver: [],
  askedAt: null, askedVia: null, askedOtherDay: false, noAnswerAt: null, noAnswerDue: false, archivedAt: null, orderId: null, createdAt: at(120), deletesOn: null, ...values,
});
type LinkedPlace = NonNullable<ConversationDetail["waiting"]>["places"][number];
/** A place linked to Mikko's conversation, where the customer waits. */
const linkedPlace = (values: Partial<Place> = {}, chat: Partial<PlaceConversation> = {}): LinkedPlace => ({ ...aPlace("p1", "Mikko Koski", values), conversation: { linked: { id: "mikko", state: "WAITS", waits: true, lastMessageId: "mikko-1", closed: null, asked: null, ...chat }, suggested: null } });
const formProducts = [{ product: { id: "blue", nameEn: "Bilberry", color: "blue" as const, active: true }, packages: [{ id: "five", labelEn: "5 L", volumeMl: 5000, priceCents: 2000, active: true }] }];

let container: HTMLDivElement;
let ordersWithNumber: OrderToLink[];
let root: Root;
let talks: Talk[];
let canReply: boolean;
let canManage: boolean;
let requests: Array<{ request: string; body: Record<string, unknown> }>;
/** Answers instead of the server, by "METHOD path after inbox/". Used once. */
let instead: Record<string, () => Response | Promise<Response>>;
let hidden: boolean;
let phone: boolean;
const refusal = (code: string, status = 409) => Response.json({ code, message: "Refused" }, { status });
const find = (id: string) => talks.find(({ detail }) => detail.id === id)!;
const sent = (request: string) => requests.filter((one) => one.request === request).map(({ body }) => body);
const asked = () => requests.filter(({ request }) => request === "GET updates").length;

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  if (url.pathname.startsWith("/api/admin/waiting-list")) {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    const request = `${init!.method} ${url.pathname.replace("/api/admin/", "")}`;
    requests.push({ request, body });
    if (instead[request]) { const answer = instead[request]; delete instead[request]; return answer(); }
    return Response.json({ data: { ...aPlace("answered", "Pekka Esimerkki"), id: url.pathname.split("/").at(-1), version: 8 } });
  }
  if (!url.pathname.startsWith("/api/admin/inbox")) return Response.json({ data: {} });
  const path = url.pathname.replace("/api/admin/inbox/", "");
  const request = `${init?.method ?? "GET"} ${path}`;
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  requests.push({ request, body });
  if (instead[request]) { const answer = instead[request]; delete instead[request]; return answer(); }
  if (path === "updates") {
    const open = url.searchParams.get("conversationId");
    const found = open ? talks.find(({ detail }) => detail.id === open) : undefined;
    const summary = Object.fromEntries(INBOX_VIEWS.map((view) => [view, view === "needs_reply" ? talks.filter(({ detail }) => detail.waitingSince).length : 0]));
    const shown = structuredClone({ list: { items: talks.map(({ detail }) => detail), total: talks.length, page: 1, summary, watcher: null }, canReply, canManage, ...(open && { conversation: found ? { detail: found.detail, messages: { items: found.messages.toReversed(), hasMore: false } } : null }) });
    const token = JSON.stringify(shown);
    return Response.json({ data: url.searchParams.get("since") === token ? { changed: false, token } : { changed: true, token, ...shown } });
  }
  const [, id, step] = path.split("/");
  if (step === "block") {
    const { detail } = talks.find((one) => one.detail.contact.id === id)!;
    const blocked = request.startsWith("POST");
    detail.contact = { ...detail.contact, blocked, version: detail.contact.version + 1 };
    Object.assign(detail, { blocked, status: "CLOSED", waitingSince: null, reply: blocked ? { allowed: false, reason: "BLOCKED" } : { allowed: true, until: null } });
    return Response.json({ data: { version: detail.contact.version } });
  }
  const found = find(id);
  if (!found) return refusal("NOT_FOUND", 404);
  const { detail } = found;
  if (step === "read") { detail.unread = "unread" in body ? 1 : 0; return Response.json({ data: null }); }
  if (step === "messages") {
    const reply = answerOf(`mine-${String(body.idempotencyKey)}`, me.name, String(body.body));
    if (!found.messages.some((one) => one.id === reply.id)) { found.messages.push(reply); detail.version += 1; detail.waitingSince = null; }
    return Response.json({ data: { message: reply } }, { status: 201 });
  }
  if (step === "orders") {
    if (request.startsWith("GET")) return Response.json({ data: ordersWithNumber });
    if (request.startsWith("DELETE")) { detail.linkedOrders = detail.linkedOrders!.filter((one) => one.id !== body.orderId); return Response.json({ data: null }); }
    const order = [...ordersWithNumber, anOrder("other", "R-OTHER")].find((one) => one.id === body.orderId || one.publicReference === body.publicReference);
    if (!order) return Response.json({ code: "VALIDATION_ERROR", message: "No order", fieldErrors: { publicReference: "NOT_FOUND" } }, { status: 422 });
    detail.linkedOrders = [...detail.linkedOrders!, order];
    return Response.json({ data: { id: order.id, publicReference: order.publicReference } });
  }
  if (step === "notes") {
    const note = message(`mine-${String(body.idempotencyKey)}`, 0, { direction: "INTERNAL", type: body.kind as "NOTE" | "CALL", sender: me.name, body: body.body as string | null, status: "SENT", ...(body.via === "TEXT" && { via: "TEXT" as const }) });
    if (!found.messages.some((one) => one.id === note.id)) { found.messages.push(note); if (body.kind === "CALL") { detail.version += 1; detail.waitingSince = null; detail.answerNotSeen = false; } }
    return Response.json({ data: { message: note } }, { status: 201 });
  }
  if (step === "customer") {
    if (body.expectedVersion !== detail.contact.version) return refusal("STALE_VERSION");
    detail.contact.version += 1;
    return Response.json({ data: { contact: { version: detail.contact.version } } });
  }
  if (body.expectedVersion !== detail.version) return refusal("STALE_VERSION");
  if (request.startsWith("DELETE")) { talks = talks.filter((one) => one !== found); return Response.json({ data: null }); }
  detail.version += 1;
  detail.status = body.action === "close" ? "CLOSED" : body.action === "snooze" ? "SNOOZED" : "OPEN";
  detail.waitingSince = body.action === "reopen" ? at(185) : null;
  return Response.json({ data: { version: detail.version } });
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open(query = "", props: { canCreateOrders?: boolean; products?: typeof formProducts } = {}) {
  window.history.replaceState(null, "", `/admin/inbox${query}`);
  await act(async () => root.render(createElement("div", null, createElement(InboxWorkspace, { me, ...props }), createElement(AdminToastRegion))));
  await wait(10);
}
const text = () => shownText(document.body)!.replace(/\s+/g, " ");
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a")].find((item) => (item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  expect(control(label), label).toBeDefined();
  await act(async () => control(label)!.click());
  await wait(10);
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
const box = () => document.querySelector<HTMLTextAreaElement>("textarea")!;
async function write(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function show(isHidden: boolean) { hidden = isHidden; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await wait(10); }

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ now: new Date(NOW) });
  hidden = false; phone = false; canReply = true; canManage = true; requests = []; instead = {}; ordersWithNumber = [];
  talks = [talk("mikko", "Mikko Koski"), talk("sari", "Sari Niemi")];
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server);
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("reading", () => {
  it("opens with nobody chosen and marks nothing; opening one takes “new” away and leaves it under Needs reply", async () => {
    await open();
    expect(text()).toContain("Choose a conversation");
    expect(text()).toContain("Waiting 3 h 5 min");
    expect(requests.map(({ request }) => request)).toEqual(["GET updates"]);
    await act(async () => row("mikko").click());
    await wait(10);
    expect(sent("PUT conversations/mikko/read")).toEqual([{ seen: "mikko-1" }]);
    expect(shownText(row("mikko"))).not.toContain("new");
    expect(shownText(row("mikko"))).toContain("Waiting");
    expect(shownText(row("sari"))).toContain("1 new");
    expect(document.querySelector("[data-new-line]")).not.toBeNull();
  });

  it("asks every 5 seconds with a conversation and every 15 without, nothing while the page is hidden, and at once when it is back", async () => {
    await open();
    await wait(14_000);
    expect(asked()).toBe(1);
    await wait(1_500);
    expect(asked()).toBe(2);
    await open("?open=mikko");
    await wait(200);
    const before = asked();
    await wait(5_100);
    expect(asked()).toBe(before + 1);
    await show(true);
    const hiddenFrom = requests.length;
    find("mikko").messages.push(message("mikko-2", 0));
    find("mikko").detail.unread = 1;
    await wait(60_000);
    expect(requests).toHaveLength(hiddenFrom);
    await show(false);
    await wait(20);
    expect(sent("PUT conversations/mikko/read").at(-1)).toEqual({ seen: "mikko-2" });
  });

  it("marks nothing on a phone while the customer covers the messages", async () => {
    phone = true;
    await open("?open=mikko&customer=1");
    expect(sent("PUT conversations/mikko/read")).toEqual([]);
    await press("Back to the conversation");
    expect(sent("PUT conversations/mikko/read")).toHaveLength(1);
  });

  it("reads a new message out politely and leaves the focus and the text where they are", async () => {
    await open("?open=mikko");
    box().focus();
    await write("Hei Mikko");
    find("mikko").messages.push(message("mikko-2", 0, { body: "Vielä yksi asia" }));
    await wait(5_100);
    expect([...document.querySelectorAll(".sr-only[role=status]")].map(({ textContent }) => textContent)).toContain("New message from Mikko Koski: Vielä yksi asia");
    expect(document.activeElement).toBe(box());
    expect(box().value).toBe("Hei Mikko");
  });

  it("shows the typed name while it does not fit the saved customer, and says that nobody has checked", async () => {
    talks = [talk("pekka", "Pekka Niemi", { customer: { id: "liisa", name: "Liisa Koskinen", phone: "+358405550131", language: "fi", note: null }, customerLink: { status: "LINKED", checked: false, customerId: "liisa", nameFits: false } })];
    await open("?open=pekka");
    expect(document.querySelector(".ui-inbox-conversation h2")!.textContent).toBe("Pekka Niemi");
    expect(box().placeholder).toBe("Write to Pekka");
    expect(document.querySelector(".ui-inbox-conversation > header")!.textContent).not.toContain("Finnish");
    const customer = shownText(document.querySelector(".ui-inbox-customer")!)!;
    expect(customer.indexOf("Nobody has checked that this is the customer")).toBeLessThan(customer.indexOf("Liisa Koskinen"));
    expect(customer).toContain("Nobody has checked that this is the customer");
  });
});

describe("calling from the customer's part (#1211)", () => {
  const ways = () => [...document.querySelectorAll('.ui-inbox-customer a:is([href^="tel:"], [href^="sms:"])')].map((item) => [item.getAttribute("aria-label"), item.getAttribute("href")]);
  const saved = { id: "liisa", name: "Liisa Koskinen", phone: "+358405550131", language: "fi" as const, note: null };
  const otherName = { customerLink: { status: "LINKED", checked: false, customerId: "liisa", nameFits: false } } as const;

  it("has Call and a message beside each number, once for the same number, and only Call for a landline", async () => {
    talks = [
      talk("mikko", "Mikko Koski"),
      talk("olavi", "Olavi Heino", { customer: null, contact: { id: "o", version: 1, name: "Olavi Heino", phone: "+35825550170", blocked: false } }),
      talk("pekka", "Pekka Niemi", { customer: saved, ...otherName }),
      talk("sari", "Sari Laine", { customer: { ...saved, phone: "+358405550139" }, ...otherName }),
      talk("nobody", "Eero Salo", { customer: null, contact: { id: "e", version: 1, name: "Eero Salo", phone: null, blocked: false } }),
    ];
    const at = async (id: string) => { await act(async () => root.unmount()); root = createRoot(container); await open(`?open=${id}`); return ways(); };
    expect(await at("mikko")).toEqual([["Call Mikko Koski", "tel:+358405550131"], ["Send a message to Mikko Koski", "sms:+358405550131"]]);
    expect(await at("olavi")).toEqual([["Call Olavi Heino", "tel:+35825550170"]]);
    expect(await at("pekka")).toEqual([["Call Pekka Niemi", "tel:+358405550131"], ["Send a message to Pekka Niemi", "sms:+358405550131"]]);
    expect(await at("sari")).toEqual([["Call Sari Laine", "tel:+358405550131"], ["Send a message to Sari Laine", "sms:+358405550131"], ["Call Liisa Koskinen", "tel:+358405550139"], ["Send a message to Liisa Koskinen", "sms:+358405550139"]]);
    expect(await at("nobody")).toEqual([]);
  });

  it("gives somebody without the right to read customers only the number the visitor typed", async () => {
    talks = [talk("mikko", "Mikko Koski", { customer: undefined })];
    await open("?open=mikko");
    expect(ways()).toEqual([["Call Mikko Koski", "tel:+358405550131"], ["Send a message to Mikko Koski", "sms:+358405550131"]]);
  });
});

describe("answering", () => {
  it("stops the first Send after a colleague's answer, keeps the text, and sends it once with a choice", async () => {
    await open("?open=mikko");
    await write("Klo 19 on liian myöhään.");
    find("mikko").messages.push(answerOf("juha-1", "Juha", "Käy hyvin."));
    instead["POST conversations/mikko/messages"] = () => refusal("CONVERSATION_MOVED_ON");
    await press("Send");
    expect(text()).toContain("Juha answered while you were writing.");
    expect(text()).toContain("Käy hyvin.");
    expect(box().value).toBe("Klo 19 on liian myöhään.");
    expect(control("Send")).toBeUndefined();
    // The keyboard must not get past the choice.
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
    expect(sent("POST conversations/mikko/messages")).toHaveLength(1);
    await press("Send mine too");
    const [first, second] = sent("POST conversations/mikko/messages");
    expect(first).toMatchObject({ lastSeenMessageId: "mikko-1" });
    expect(first).not.toHaveProperty("sendAnyway");
    expect(second).toMatchObject({ sendAnyway: true, body: "Klo 19 on liian myöhään." });
    expect(box().value).toBe("");
  });

  it("sends one message for a double press and for another try after a lost answer", async () => {
    await open("?open=mikko");
    await write("Kyllä käy.");
    let lose!: () => void;
    instead["POST conversations/mikko/messages"] = () => new Promise((_, reject) => { lose = () => reject(new TypeError("Failed to fetch")); });
    await act(async () => { control("Send")!.click(); control("Send")!.click(); });
    expect(sent("POST conversations/mikko/messages")).toHaveLength(1);
    await act(async () => lose());
    await wait(10);
    expect(text()).toContain("It is not known if your reply was sent.");
    expect(readInboxDraft(me.id, "mikko").text).toBe("Kyllä käy.");
    await press("Try again");
    const keys = sent("POST conversations/mikko/messages").map(({ idempotencyKey }) => idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(readInboxDraft(me.id, "mikko").text).toBe("");
    // The same words later are a new reply.
    await write("Kyllä käy.");
    await press("Send");
    expect(sent("POST conversations/mikko/messages").at(-1)!.idempotencyKey).not.toBe(keys[0]);
  });

  it("Enter makes a new line, and Ctrl or ⌘ with Enter sends", async () => {
    await open("?open=mikko");
    await write("Hei");
    const key = (init: KeyboardEventInit) => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...init })); });
    await key({});
    expect(sent("POST conversations/mikko/messages")).toHaveLength(0);
    await key({ metaKey: true });
    expect(sent("POST conversations/mikko/messages")).toHaveLength(1);
  });

  it("keeps each draft for its conversation and person, and removes it with the conversation", async () => {
    await open("?open=mikko");
    await write("Luonnos");
    await act(async () => row("sari").click());
    await wait(10);
    expect(box().value).toBe("");
    await act(async () => row("mikko").click());
    await wait(10);
    expect(box().value).toBe("Luonnos");
    expect(Object.values({ ...window.sessionStorage }).join()).not.toMatch(/Koski|555/);
    talks = talks.filter(({ detail }) => detail.id !== "mikko");
    await wait(5_100);
    expect(text()).toContain("This conversation is gone");
    expect(shownText(row("sari"))).toContain("Sari Niemi");
    expect(readInboxDraft(me.id, "mikko").text).toBe("");
    saveInboxDraft("juha", "sari", "Juhan teksti");
    expect(readInboxDraft(me.id, "sari").text).toBe("");
  });
});

describe("notes and calls", () => {
  const REPLIES = "POST conversations/mikko/messages";
  const NOTES = "POST conversations/mikko/notes";
  const choose = async (label: string) => {
    const option = [...document.querySelectorAll<HTMLElement>(".ui-inbox-composer .ui-segment")].find((item) => shownText(item) === label)!;
    await act(async () => option.querySelector("input")!.click());
  };
  const chosen = () => shownText(document.querySelector(".ui-inbox-composer .ui-segment:has(:checked)")!);
  const ctrlEnter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));

  it("saves a note for staff only, once for a double press of the button or the keys, and goes back to Reply", async () => {
    await open("?open=mikko");
    await write("Soitan illalla.");
    await choose("Note");
    expect(text()).toContain("Only staff see a note.");
    expect(control("Send")).toBeUndefined();
    await act(async () => { control("Save note")!.click(); control("Save note")!.click(); });
    await wait(10);
    expect(sent(NOTES)).toEqual([{ kind: "NOTE", body: "Soitan illalla.", idempotencyKey: expect.any(String) }]);
    expect(find("mikko").detail.waitingSince).not.toBeNull();
    expect([chosen(), box().value]).toEqual(["Reply", ""]);
    expect(document.activeElement).toBe(box());
    await ctrlEnter();
    await choose("Note");
    await write("Toinen");
    await ctrlEnter();
    await ctrlEnter();
    await wait(10);
    expect(sent(NOTES).map(({ body }) => body)).toEqual(["Soitan illalla.", "Toinen"]);
    expect(sent(REPLIES)).toEqual([]);
  });

  it("writes down a call also without words, once for a double press", async () => {
    await open("?open=mikko");
    await choose("Call");
    await act(async () => { control("Save call")!.click(); control("Save call")!.click(); });
    await ctrlEnter();
    await wait(10);
    expect(sent(NOTES)).toEqual([{ kind: "CALL", body: null, idempotencyKey: expect.any(String) }]);
    expect(find("mikko").detail.waitingSince).toBeNull();
    expect(text()).toContain("Phone call");
    expect(sent(REPLIES)).toEqual([]);
  });

  it("tries a note again as a note with its own key, never as the reply that was lost before it", async () => {
    await open("?open=mikko");
    await write("Sama teksti");
    instead[REPLIES] = lost;
    await press("Send");
    expect(control("Try again")).toBeDefined();
    await choose("Note");
    // It would send the reply.
    expect(control("Try again")).toBeUndefined();
    instead[NOTES] = lost;
    await press("Save note");
    expect(text()).toContain("It is not known if your note was saved.");
    await press("Try again");
    expect(sent(REPLIES)).toHaveLength(1);
    const [first, second] = sent(NOTES);
    expect(second).toEqual(first);
    expect(first.idempotencyKey).not.toBe(sent(REPLIES)[0].idempotencyKey);
  });

  it("keeps the key of a lost reply while the person looks at Note and comes back", async () => {
    await open("?open=mikko");
    await write("Kyllä käy.");
    instead[REPLIES] = lost;
    await press("Send");
    await choose("Note");
    await choose("Reply");
    await press("Send");
    const [first, second] = sent(REPLIES);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(sent(NOTES)).toEqual([]);
  });

  it("brings an unfinished note back as a note, and drops a draft of an unknown kind", async () => {
    await open("?open=mikko");
    await choose("Note");
    await write("Vain meille");
    await act(async () => row("sari").click());
    await wait(10);
    expect([chosen(), box().value]).toEqual(["Reply", ""]);
    await act(async () => row("mikko").click());
    await wait(10);
    expect([chosen(), box().value]).toEqual(["Note", "Vain meille"]);
    await ctrlEnter();
    await wait(10);
    expect(sent(NOTES)).toHaveLength(1);
    expect(sent(REPLIES)).toEqual([]);
    window.sessionStorage.setItem("metsanilo-admin-inbox-drafts", JSON.stringify({ userId: me.id, drafts: [["mikko", "Vain meille", "MEMO"]] }));
    expect(readInboxDraft(me.id, "mikko")).toEqual({ text: "", kind: "REPLY" });
  });

  it("does not stop a note after a colleague's answer, and still stops the reply", async () => {
    await open("?open=mikko");
    await write("Klo 19 on liian myöhään.");
    find("mikko").messages.push(answerOf("juha-1", "Juha", "Käy hyvin."));
    instead[REPLIES] = () => refusal("CONVERSATION_MOVED_ON");
    await press("Send");
    await choose("Note");
    expect(text()).not.toContain("answered while you were writing");
    await choose("Reply");
    await ctrlEnter();
    expect(control("Send")).toBeUndefined();
    expect(sent(REPLIES)).toHaveLength(1);
    await choose("Note");
    await press("Save note");
    expect(sent(NOTES)).toHaveLength(1);
  });

  it.each(["BLOCKED", "PAUSED"] as const)("takes a call but no reply while the customer cannot be answered here: %s", async (reason) => {
    find("mikko").detail.reply = { allowed: false, reason };
    await open("?open=mikko");
    expect(box()).toBeNull();
    await choose("Call");
    await write("Sovittu klo 18.");
    box().focus();
    await press("Save call");
    expect(sent(NOTES)).toMatchObject([{ kind: "CALL", body: "Sovittu klo 18." }]);
    expect(box()).toBeNull();
    // The writing box is gone, so the keyboard goes on from the choice.
    expect(document.activeElement).toBe(document.querySelector('.ui-inbox-composer input[value="REPLY"]'));
  });
});

describe("who is writing (#1205)", () => {
  const ANSWERS = "PUT conversations/pekka/customer";
  const liisa = { id: "liisa", name: "Liisa Koskinen", version: 4, orders: 3 };
  const person = { id: "liisa", name: "Liisa Koskinen", phone: "+358405550131", language: "fi" as const, note: null };
  const pekka = (values: Partial<ConversationDetail>) => { talks = [talk("pekka", "Pekka Niemi", { customer: person, customerLink: { status: "LINKED", checked: false, customerId: "liisa", nameFits: false }, canChangeCustomers: true, madeHere: false, ...values })]; };
  const answers = () => [...document.querySelectorAll(".ui-entry-answers button")].map((button) => shownText(button));
  const owner = { kind: "OWNER" as const, customer: liisa, fields: ["mobile" as const], emptied: ["mobile" as const] };

  it("asks when the name fits, and Same person links with the version that was shown", async () => {
    pekka({ question: { kind: "FITS", customer: liisa } });
    find("pekka").detail.contact.name = "Liisa Koskinen";
    await open("?open=pekka");
    expect(text()).toContain("Who is writing? They wrote the name “Liisa Koskinen”. The number was typed, and nobody has checked it.");
    expect(text()).not.toContain("Nobody has checked that this is the customer");
    expect(answers()).toEqual(["Same person", "Somebody else"]);
    await press("Same person");
    expect(sent(ANSWERS)).toEqual([{ expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: "liisa", version: 4 } }]);
    expect(text()).toContain("Linked to Liisa Koskinen");
    expect(control("Undo")).toBeUndefined();
  });

  it("names the customer it asks about when the conversation is linked to another", async () => {
    pekka({ question: { kind: "FITS", customer: { id: "pekka-2", name: "Pekka Niemi", version: 1, orders: 2 } } });
    await open("?open=pekka");
    expect(text()).toContain("The name and number fit Pekka Niemi, 2 orders.");
  });

  it("takes the new-owner question away when a colleague answered meanwhile, and never brings it back by itself", async () => {
    pekka({ question: owner });
    await open("?open=pekka");
    await press("Pekka, new owner of the number");
    Object.assign(find("pekka").detail, { question: null, customerLink: { status: "LINKED", checked: true, customerId: "liisa", nameFits: false } });
    find("pekka").detail.contact.version = 2;
    await wait(5_100);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    find("pekka").detail.question = owner;
    await wait(5_100);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(sent(ANSWERS)).toEqual([]);
  });

  it("says that Undo failed also after the person opened another conversation, and the note can be closed", async () => {
    pekka({ question: { kind: "FITS", customer: liisa } });
    talks.push(talk("sari", "Sari Niemi"));
    await open("?open=pekka");
    await press("Somebody else");
    await act(async () => row("sari").click());
    await wait(10);
    instead[ANSWERS] = () => refusal("NOTHING_TO_UNDO");
    await press("Undo");
    expect(text()).toContain("Not undone. Something changed since");
    await press("Close message");
    expect(text()).not.toContain("Not undone.");
  });

  it("undoes Somebody else with the version that was saved, and says when something changed since", async () => {
    pekka({ question: { kind: "FITS", customer: liisa } });
    await open("?open=pekka");
    await press("Somebody else");
    await press("Undo");
    expect(sent(ANSWERS)).toEqual([{ expectedVersion: 1, answer: { answer: "NOT_THEM" } }, { expectedVersion: 2, answer: { answer: "UNDO" } }]);
    await press("Somebody else");
    instead[ANSWERS] = () => refusal("NOTHING_TO_UNDO");
    await press("Undo");
    expect(text()).toContain("Not undone. Something changed since, so it stays as it is now.");
  });

  it("asks once more before the number moves to a new owner, and changes nothing before that", async () => {
    pekka({ question: owner });
    await open("?open=pekka");
    expect(answers()).toEqual(["Liisa Koskinen", "Pekka, they share the number", "Pekka, new owner of the number", "Wrong number"]);
    await press("Pekka, new owner of the number");
    expect(sent(ANSWERS)).toEqual([]);
    expect(text()).toContain("The number leaves the profile of Liisa Koskinen. Liisa then has no phone number saved.");
    await act(async () => document.querySelector<HTMLFormElement>("[role=dialog] form")!.requestSubmit());
    await wait(10);
    expect(sent(ANSWERS)).toEqual([{ expectedVersion: 1, answer: { answer: "NEW_OWNER", customerId: "liisa", version: 4 } }]);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Pekka, they share the number");
    expect(sent(ANSWERS)[1]).toEqual({ expectedVersion: 2, answer: { answer: "SHARED", customerId: "liisa", version: 4 } });
  });

  it("offers nothing that changes a saved customer without the right, and names the right", async () => {
    pekka({ question: owner, canChangeCustomers: false });
    await open("?open=pekka");
    expect(answers()).toEqual(["Liisa Koskinen", "Wrong number"]);
    expect(text()).toMatch(/Another answer needs the permission “.+”/);
  });

  it("lets staff choose between several customers, and keeps the question when it changed meanwhile", async () => {
    pekka({ customer: null, customerLink: { status: "SUGGESTED", checked: false }, suggestedCustomers: 2, question: { kind: "CHOOSE", field: "mobile", customers: [liisa, { id: "ville", name: "Ville Koskinen", version: 1, orders: 1 }] } });
    await open("?open=pekka");
    expect(answers()).toEqual(["Liisa Koskinen, 3 orders", "Ville Koskinen, 1 order", "Somebody else"]);
    instead[ANSWERS] = () => refusal("CUSTOMER_QUESTION_OPEN");
    await press("Ville Koskinen, 1 order");
    expect(text()).toContain("Not saved. A saved customer changed meanwhile.");
    expect(answers()).toHaveLength(3);
  });

  it("asks again after Somebody else, without that answer", async () => {
    pekka({ customer: null, customerLink: { status: "UNLINKED", checked: true }, question: { kind: "FITS", customer: liisa } });
    await open("?open=pekka");
    expect(text()).toContain("The name and number fit Liisa Koskinen, 3 orders.");
    expect(answers()).toEqual(["Same person"]);
  });

  it("asks nobody who may only read, and nothing about a customer this message made", async () => {
    canReply = false;
    pekka({ question: owner, reply: { allowed: false, reason: "NO_PERMISSION" } });
    await open("?open=pekka");
    expect(answers()).toEqual([]);
    expect(text()).toContain("Nobody has checked that this is the customer");
    canReply = true;
    pekka({ madeHere: true, customerLink: { status: "LINKED", checked: false, customerId: "liisa", nameFits: true } });
    await wait(5_100);
    expect(answers()).toEqual([]);
    expect(text()).not.toContain("Nobody has checked");
  });
});

describe("an answer the customer has not seen (#1205)", () => {
  const NOTES = "POST conversations/mikko/notes";
  const unseen = (values: Partial<ConversationDetail> = {}) => Object.assign(find("mikko").detail, { waitingSince: null, answerNotSeen: true, ...values });

  it("offers to call or text, and writes down which, once for a double press and for another try after a lost answer", async () => {
    unseen();
    await open("?open=mikko");
    expect(text()).toContain("10 minutes have passed. The answer is not seen yet.");
    expect(control("Call")!.getAttribute("href")).toBe("tel:+358405550131");
    instead[NOTES] = () => Promise.reject(new TypeError("Failed to fetch"));
    await act(async () => { control("Sent as text")!.click(); control("Sent as text")!.click(); });
    await wait(10);
    expect(text()).toContain("It is not known if this was saved. Pressing again saves it only once.");
    await press("Sent as text");
    const [lost, saved, ...more] = sent(NOTES);
    expect([saved, more]).toEqual([lost, []]);
    expect(saved).toEqual({ kind: "CALL", via: "TEXT", body: null, idempotencyKey: expect.any(String) });
    expect(control("I called")).toBeUndefined();
    expect(shownText(document.querySelector(".ui-inbox-message:last-child")!)).toContain("Sent as text");
    expect(document.activeElement).not.toBe(document.body);
  });

  const answers = (values: Array<Partial<Message>>) => { find("mikko").messages = [find("mikko").messages[0], ...values.map((value, index) => message(`a${index}`, 60 - index, { direction: "OUT", status: "SENT", ...value }))]; };
  const textLink = () => control("Write as text message")?.getAttribute("href");

  it("opens a text message with every answer that was not seen, and writes nothing down (#1438)", async () => {
    unseen();
    answers([{ body: "Nähty", status: "READ" }, { body: "Kyllä voi & sopii?" }, { type: "NOTE", body: "Vain meille" }, { body: "Ei lähtenyt", status: "FAILED" }, { body: "Nähdään torilla." }]);
    await open("?open=mikko");
    expect(textLink()).toBe(`sms:+358405550131?&body=${encodeURIComponent("Kyllä voi & sopii?\n\nNähdään torilla.")}`);
    await act(async () => { const link = control("Write as text message")!; link.addEventListener("click", (event) => event.preventDefault()); link.click(); });
    expect(sent(NOTES)).toEqual([]);
    expect(control("Sent as text")).toBeDefined();
  });

  it("leaves out answers from before a call, and has no text message without an answer (#1438)", async () => {
    unseen();
    answers([{ body: "Ennen soittoa" }, { type: "CALL", body: null }, { body: "Soiton jälkeen" }]);
    await open("?open=mikko");
    expect(textLink()).toMatch(/body=Soiton%20j%C3%A4lkeen$/);
    find("mikko").messages = [find("mikko").messages[0]];
    Object.assign(find("mikko").detail, { waitingSince: at(185), answerNotSeen: false, reply: { allowed: false, reason: "ENDED" } });
    await open("?open=mikko");
    await wait(5_100);
    expect(textLink()).toBeUndefined();
    expect(control("Sent as text")).toBeDefined();
  });

  it("offers only a call for a landline (#1438)", async () => {
    unseen();
    answers([{ body: "Kyllä voi." }]);
    Object.assign(find("mikko").detail.contact!, { phone: "+35826335500" });
    Object.assign(find("mikko").detail.customer!, { phone: "+35826335500" });
    await open("?open=mikko");
    expect(text()).toContain("The answer is not seen yet. Call the customer.");
    expect([control("Call") !== undefined, control("I called") !== undefined, textLink(), control("Sent as text")]).toEqual([true, true, undefined, undefined]);
  });

  it("says in the list who has waited too long (#1438)", async () => {
    // Back from Later just now: the mark still counts from the message.
    Object.assign(find("mikko").detail, { waitingSince: at(5), lateSince: at(185) });
    await open();
    expect(shownText(row("mikko"))).toContain("Late, waiting 3 h 5 min");
    expect(shownText(row("sari"))).not.toContain("Late");
  });

  it("writes down a call", async () => {
    unseen();
    await open("?open=mikko");
    await press("I called");
    expect(sent(NOTES)).toEqual([{ kind: "CALL", body: null, idempotencyKey: expect.any(String) }]);
  });

  it("offers it at once after the customer ended the chat, also while they wait for the first answer, and keeps what was being written", async () => {
    await open("?open=mikko");
    expect(control("I called")).toBeUndefined();
    await write("Luonnos");
    find("mikko").detail.reply = { allowed: false, reason: "ENDED" };
    await wait(5_100);
    expect(text()).toContain("The customer still waits for an answer.");
    expect(text()).toContain("The customer ended the chat on their device.");
    expect([box().readOnly, box().value]).toEqual([true, "Luonnos"]);
    await press("I called");
    expect(control("I called")).toBeUndefined();
  });

  it("says the chat is too old to open, not that the customer ended it, and still takes a note or a call (#1360)", async () => {
    Object.assign(find("mikko").detail, { reply: { allowed: false, reason: "TOO_OLD" } });
    await open("?open=mikko");
    expect(text()).toContain("The customer still waits for an answer.");
    expect(text()).toContain("This chat is too old for the customer to open.");
    expect(text()).not.toContain("ended the chat");
    expect(document.querySelector(".ui-inbox-composer textarea")).toBeNull();
    unseen({ reply: { allowed: false, reason: "TOO_OLD" } });
    await wait(5_100);
    expect(text()).toContain("The answer was not seen.");
    for (const kind of ["Note", "Call"]) {
      await act(async () => [...document.querySelectorAll<HTMLElement>(".ui-inbox-composer label")].find((label) => shownText(label) === kind)!.click());
      expect(box().readOnly).toBe(false);
    }
  });

  it("shows no buttons to somebody who may only read, or for a blocked visitor", async () => {
    canReply = false;
    unseen({ reply: { allowed: false, reason: "NO_PERMISSION" } });
    await open("?open=mikko");
    expect(control("I called")).toBeUndefined();
    canReply = true;
    unseen({ blocked: true, reply: { allowed: false, reason: "BLOCKED" } });
    await wait(5_100);
    expect(control("I called")).toBeUndefined();
  });
});

it("shows what the customer asked the bot before their first message (#1205)", async () => {
  find("mikko").messages[0].asked = [{ question: "Entä koira?", topic: "No answer" }];
  await open("?open=mikko");
  const log = text();
  expect(log.indexOf("First the customer asked the bot")).toBeGreaterThan(-1);
  expect(log.indexOf("Entä koira?")).toBeLessThan(log.lastIndexOf("Hei, Mikko Koski kysyy"));
});

describe("ready texts", () => {
  const REPLIES = "POST conversations/mikko/messages";
  const pick = (title: string) => act(async () => [...document.querySelectorAll<HTMLElement>(".ui-inbox-ready button")].find((item) => shownText(item)!.startsWith(title))!.click());

  it("puts a text under what is written, keeps the focus in the box and sends nothing by itself", async () => {
    await open("?open=mikko");
    await write("Hei taas.");
    await press("Ready texts");
    await pick("Thanks, we call today");
    expect(box().value).toBe("Hei taas.\n\nHei Mikko! Kiitos viestistä. Soitamme sinulle vielä tänään.");
    expect(document.activeElement).toBe(box());
    expect(readInboxDraft(me.id, "mikko").text).toBe(box().value);
    expect(sent(REPLIES)).toEqual([]);
  });

  it("greets with the typed name and in Finnish while nobody has checked another person's details", async () => {
    Object.assign(find("mikko").detail, { name: "Pekka Niemi", customerLink: { status: "LINKED", checked: false, customerId: "c-mikko", nameFits: false } });
    find("mikko").detail.contact.name = "Pekka Niemi";
    find("mikko").detail.customer!.language = "en";
    await open("?open=mikko");
    await press("Ready texts");
    expect(document.querySelector(".ui-inbox-ready")!.textContent).toContain("Hei Pekka! Varauksesi");
    expect(document.querySelector(".ui-inbox-ready")!.textContent).not.toContain("Mikko");
  });

  it("says and uses the language the customer writes in, before the saved one (#1376)", async () => {
    find("mikko").detail.language = "en";
    await open("?open=mikko");
    expect(document.body.textContent).toContain("Website chat, in English");
    await press("Ready texts");
    expect(document.querySelector(".ui-inbox-ready")!.textContent).toContain("Hello Mikko!");
  });

  it("never greets a visitor without a name by the saved name that nobody has checked", async () => {
    Object.assign(find("mikko").detail, { customerLink: { status: "LINKED", checked: false, customerId: "c-mikko", nameFits: null } });
    find("mikko").detail.contact.name = null;
    find("mikko").detail.customer!.language = "en";
    await open("?open=mikko");
    await press("Ready texts");
    expect(document.querySelector(".ui-inbox-ready")!.textContent).toContain("Hello! Your reservation is now cancelled.");
    expect(document.querySelector(".ui-inbox-ready")!.textContent).not.toContain("Mikko");
  });

  it("stops Send, also with the keys, until the blank is filled in, and leaves other brackets alone", async () => {
    find("mikko").detail.pickup.fi.name = "";
    await open("?open=mikko");
    await press("Ready texts");
    await pick("Pickup place and time");
    await press("Send");
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
    expect(text()).toContain("Fill in [paikka] first.");
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("[paikka]");
    expect(sent(REPLIES)).toEqual([]);
    await write("Nouto torilta [katso kartta].");
    expect(text()).not.toContain("Fill in");
    await press("Send");
    expect(sent(REPLIES)).toHaveLength(1);
  });

  it("offers none for a note or a call", async () => {
    await open("?open=mikko");
    await act(async () => document.querySelector<HTMLElement>('.ui-inbox-composer input[value="NOTE"]')!.click());
    expect(control("Ready texts")).toBeUndefined();
  });
});

describe("blocking and deleting", () => {
  const submit = async () => { await act(async () => document.querySelector<HTMLFormElement>("[role=dialog] form")!.requestSubmit()); await wait(10); };

  it("blocks after a question, says so where the reply was, and unblocks with the new version", async () => {
    await open("?open=mikko");
    await press("Block");
    expect(sent("POST contacts/contact-mikko/block")).toEqual([]);
    expect(text()).toContain("Reservations and the place in line stay.");
    await submit();
    expect(sent("POST contacts/contact-mikko/block")).toEqual([{ expectedVersion: 1 }]);
    expect(text()).toContain("This person is blocked.");
    await press("Unblock");
    expect(sent("DELETE contacts/contact-mikko/block")).toEqual([{ expectedVersion: 2 }]);
    expect(text()).toContain("This visitor can write again.");
    expect(control("Block")).toBeDefined();
  });

  it("deletes only with a reason, and takes the conversation and its draft away", async () => {
    await open("?open=mikko");
    await write("Luonnos");
    await press("Delete conversation");
    await submit();
    expect(text()).toContain("Choose a reason.");
    expect(sent("DELETE conversations/mikko")).toEqual([]);
    await act(async () => { const select = document.querySelector<HTMLSelectElement>("[role=dialog] select")!; select.value = "Spam or a test"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await submit();
    expect(sent("DELETE conversations/mikko")).toEqual([{ reason: "Spam or a test", expectedVersion: 1 }]);
    expect(row("mikko")).toBeNull();
    expect(window.location.search).not.toContain("mikko");
    expect(readInboxDraft(me.id, "mikko").text).toBe("");
  });

  it("keeps the question open and says why when it was not deleted", async () => {
    await open("?open=mikko");
    await press("Delete conversation");
    await act(async () => { const select = document.querySelector<HTMLSelectElement>("[role=dialog] select")!; select.value = "Spam or a test"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    instead["DELETE conversations/mikko"] = () => refusal("STALE_VERSION");
    await submit();
    expect(shownText(document.querySelector("[role=dialog]")!)).toContain("Not deleted.");
    expect(row("mikko")).not.toBeNull();
  });

  it("shows neither without the right", async () => {
    canManage = false;
    await open("?open=mikko");
    for (const label of ["Block", "Delete conversation"]) expect(control(label), label).toBeUndefined();
  });
});

describe("orders (#1204)", () => {
  const submit = async () => { await act(async () => document.querySelector<HTMLFormElement>("[role=dialog] form")!.requestSubmit()); await wait(10); };
  const panel = () => shownText(document.querySelector("[aria-labelledby=ui-inbox-orders]")!)!.replace(/\s+/g, " ");
  const type = (value: string) => act(async () => {
    const field = document.querySelector<HTMLInputElement>("[role=dialog] input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("opens New order with the conversation's ID only, for somebody who may create orders", async () => {
    await open("?open=mikko", { canCreateOrders: true });
    expect(control("New order")!.getAttribute("href")).toBe("/admin/manual-orders?conversation=mikko");
    await open("?open=sari");
    expect(control("New order")).toBeUndefined();
    expect(control("Link an order")).toBeDefined();
  });

  it("shows a linked order once, first, and marks it", async () => {
    const linked = anOrder("both", "R-BOTH");
    Object.assign(find("mikko").detail, { openOrders: [anOrder("open", "R-OPEN"), linked], linkedOrders: [linked] });
    await open("?open=mikko");
    expect(panel().match(/R-[A-Z]{4}/g)).toEqual(["R-BOTH", "R-OPEN"]);
    expect(panel().match(/Linked to this conversation/g)).toHaveLength(1);
    expect(control("Unlink R-OPEN")).toBeUndefined();
  });

  it("links one with the same number by pressing it, or another by its number", async () => {
    ordersWithNumber = [anOrder("same", "R-SAME")];
    await open("?open=mikko");
    await press("Link an order");
    await act(async () => document.querySelector<HTMLButtonElement>("[role=dialog] .ui-inbox-ready button")!.click());
    await wait(10);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await press("Link an order");
    await submit();
    expect(text()).toContain("Write the order number.");
    await type("R-WRONG");
    await submit();
    expect(text()).toContain("No order has this number.");
    await type("R-OTHER");
    await submit();
    expect(sent("POST conversations/mikko/orders")).toEqual([{ orderId: "same" }, { publicReference: "R-WRONG" }, { publicReference: "R-OTHER" }]);
    expect(panel()).toContain("R-SAME");
    expect(panel()).toContain("R-OTHER");
  });

  it("unlinks, and Undo links the same order again", async () => {
    ordersWithNumber = [anOrder("same", "R-SAME")];
    find("mikko").detail.linkedOrders = [...ordersWithNumber];
    await open("?open=mikko");
    await press("Unlink R-SAME");
    expect(panel()).not.toContain("R-SAME");
    await press("Undo");
    expect(sent("DELETE conversations/mikko/orders")).toEqual([{ orderId: "same" }]);
    expect(sent("POST conversations/mikko/orders")).toEqual([{ orderId: "same" }]);
    expect(panel()).toContain("R-SAME");
  });

  it("shows nothing without orders.read, and no buttons to somebody who may only read", async () => {
    canReply = false;
    find("mikko").detail.linkedOrders = [anOrder("same", "R-SAME")];
    await open("?open=mikko", { canCreateOrders: true });
    expect(panel()).toContain("R-SAME");
    for (const label of ["New order", "Link an order", "Unlink R-SAME"]) expect(control(label), label).toBeUndefined();
    delete find("sari").detail.linkedOrders;
    delete find("sari").detail.openOrders;
    await open("?open=sari");
    expect(document.querySelector("[aria-labelledby=ui-inbox-orders]")).toBeNull();
  });
});

describe("changing a conversation", () => {
  it("closes it, and Undo opens it again with the saved version", async () => {
    await open("?open=mikko");
    await press("Close");
    expect(text()).toContain("Closed: Mikko Koski");
    expect(window.location.search).toBe("");
    await press("Undo");
    expect(sent("PATCH conversations/mikko")).toEqual([{ action: "close", expectedVersion: 1 }, { action: "reopen", expectedVersion: 2 }]);
    expect(find("mikko").detail.status).toBe("OPEN");
  });

  it("changes nothing with Undo after somebody else changed it, and says so", async () => {
    await open("?open=mikko");
    await press("Set for later");
    await act(async () => document.querySelector<HTMLFormElement>("[role=dialog] form")!.requestSubmit());
    await wait(10);
    expect(sent("PATCH conversations/mikko")).toEqual([{ action: "snooze", until: expect.stringMatching(/^2027-01-07T13:00:00/), expectedVersion: 1 }]);
    find("mikko").detail.version += 1;
    await press("Undo");
    expect(find("mikko").detail.status).toBe("SNOOZED");
    expect(text()).toContain("Not undone. Somebody changed this conversation meanwhile, so it stays as it is now.");
  });

  it("offers Mark as unread only while the customer waits, and closes the conversation so it stays unread", async () => {
    await open("?open=mikko");
    await press("Mark as unread");
    await wait(20_000);
    expect(sent("PUT conversations/mikko/read").at(-1)).toEqual({ unread: true });
    expect(shownText(row("mikko"))).toContain("1 new");
    find("sari").detail.waitingSince = null;
    await open("?open=sari");
    expect(control("Mark as unread")).toBeUndefined();
  });
});

describe("rights", () => {
  it("shows no writing box and no button that changes something to somebody who may only read", async () => {
    canReply = false;
    find("mikko").detail.reply = { allowed: false, reason: "NO_PERMISSION" };
    await open("?open=mikko");
    expect(text()).toContain("You can read, but not answer.");
    expect(box()).toBeNull();
    expect(document.querySelector(".ui-inbox-composer .ui-segmented")).toBeNull();
    for (const label of ["Send", "Close", "Set for later", "Take it", "I’m watching today"]) expect(control(label), label).toBeUndefined();
    expect(control("Mark as unread")).toBeDefined();
  });

  it("keeps the text on the screen when the right to answer goes away", async () => {
    await open("?open=mikko");
    await write("Luonnos");
    canReply = false;
    find("mikko").detail.reply = { allowed: false, reason: "NO_PERMISSION" };
    await wait(5_100);
    expect(box().readOnly).toBe(true);
    expect(box().value).toBe("Luonnos");
    expect(control("Send")).toBeUndefined();
  });

  it("takes the customers off the screen and stops asking when the right to read goes away", async () => {
    await open("?open=mikko");
    instead["GET updates"] = () => refusal("FORBIDDEN", 403);
    await wait(5_100);
    expect(text()).toContain("You can no longer open Inbox");
    expect(text()).not.toContain("Mikko");
    const before = asked();
    await wait(60_000);
    expect(asked()).toBe(before);
  });
});

it("says that the list did not load and tries again", async () => {
  instead["GET updates"] = () => refusal("INTERNAL_ERROR", 500);
  await open();
  expect(text()).toContain("Conversations did not load");
  await press("Try again");
  expect(row("mikko")).not.toBeNull();
});

it("moves the focus into a conversation opened with the keyboard, and Escape brings it back to the row", async () => {
  await open();
  row("sari").focus();
  await act(async () => row("sari").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
  await wait(10);
  expect(document.activeElement!.textContent).toBe("Sari Niemi");
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await wait(10);
  expect(document.activeElement).toBe(row("sari"));
});

describe("the waiting list beside a conversation (#1207)", () => {
  const nothing = { canChange: true, places: [], suggested: null, lines: [] };
  const card = () => shownText(document.querySelector('[aria-labelledby="ui-inbox-waiting"]')!)!.replace(/\s+/g, " ");
  const waits = (values: Partial<NonNullable<ConversationDetail["waiting"]>>) => { find("mikko").detail.waiting = { ...nothing, ...values }; };

  it("is left out without the right, and says when the person waits for nothing", async () => {
    await open("?open=mikko");
    expect(document.querySelector("#ui-inbox-waiting")).toBeNull();
    waits({});
    await wait(6000);
    expect(card()).toBe("Waiting listNot waiting for anything");
  });

  it("shows the place, unlinks it, and Undo sends the version it got", async () => {
    waits({ places: [linkedPlace()] });
    await open("?open=mikko");
    expect(card()).toContain("Bilberry 10 L6 Aug, 2nd in line");
    expect(card()).not.toContain("Mikko Koski");
    expect(document.querySelector<HTMLAnchorElement>('[aria-labelledby="ui-inbox-waiting"] a')!.getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&open=p1");
    await press("Unlink Bilberry 10 L");
    expect(sent("PATCH waiting-list/p1")).toEqual([{ action: "UNLINK", expectedVersion: 7 }]);
    expect(text()).toContain("No longer linked.");
    await press("Undo");
    expect(sent("PATCH waiting-list/p1")[1]).toEqual({ action: "UNDO_LINK", expectedVersion: 8 });
  });

  it("asks about the same number, and says it when somebody was first", async () => {
    waits({ suggested: aPlace("p2", "Pekka Esimerkki", { fulfillmentDate: null }) });
    await open("?open=mikko");
    expect(card()).toContain("Same number on the waiting list. Pekka Esimerkki, bilberry 10 L, any new day.");
    instead["PATCH waiting-list/p2"] = () => refusal("STALE_VERSION");
    await press("Same person");
    expect(text()).toContain("Not saved. Somebody else changed this place in line. Look at it again.");
    await press("Same person");
    await press("Somebody else");
    expect(sent("PATCH waiting-list/p2").slice(1)).toEqual([{ action: "LINK", expectedVersion: 7, conversationId: "mikko" }, { action: "REFUSE_LINK", expectedVersion: 7, conversationId: "mikko" }]);
  });

  it("has no buttons for somebody who may only look, or while the visitor is blocked", async () => {
    waits({ canChange: false, places: [linkedPlace()], suggested: aPlace("p2", "Pekka Esimerkki") });
    await open("?open=mikko", { products: formProducts, canCreateOrders: true });
    const buttons = () => ["Unlink Bilberry 10 L", "Write", "Make the order", "Same person", "Somebody else", "Add to waiting list"].filter((label) => control(label));
    expect(buttons()).toEqual([]);
    find("mikko").detail.waiting!.canChange = true;
    await wait(6000);
    expect(buttons()).toHaveLength(6);
    Object.assign(find("mikko").detail, { blocked: true });
    await wait(6000);
    expect(buttons()).toEqual([]);
  });

  it("asks in the chat with the ready words, and stops when the customer wrote meanwhile", async () => {
    waits({ places: [linkedPlace()] });
    await open("?open=mikko", { canCreateOrders: true });
    expect(control("Make the order")!.getAttribute("href")).toBe("/admin/manual-orders?waiting=p1&conversation=mikko");
    await press("Write");
    const dialog = () => shownText(document.querySelector('[role="dialog"]')!)!;
    // The message is on the screen beside it, so nobody is sent to read it first.
    expect(dialog()).toContain("Mikko has a chat with us, so you can ask there.");
    expect(control("Open conversation")).toBeUndefined();
    instead["POST conversations/mikko/messages"] = () => {
      find("mikko").messages.push(message("mikko-2", 0));
      waits({ places: [linkedPlace({}, { lastMessageId: "mikko-2" })] });
      return refusal("CONVERSATION_MOVED_ON");
    };
    await press("Send in the chat");
    expect(dialog()).toContain("Not sent. Mikko or a colleague wrote while you were writing. Read it, then send again.");
    await press("Send in the chat");
    const [first, second] = sent("POST conversations/mikko/messages");
    expect(first).toMatchObject({ lastSeenMessageId: "mikko-1", waitingEntry: { id: "p1", expectedVersion: 7, otherDay: false } });
    expect(first.body).toContain("Mustikka 10 l");
    expect(second).toEqual({ ...first, lastSeenMessageId: "mikko-2" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(text()).toContain("Sent. Mikko is marked as asked.");
    expect(control("Undo")).toBeUndefined();
  });

  it("offers for each state the steps the list has, and saves a text message with Undo", async () => {
    const steps = () => ["Write", "Make the order", "Offer another day"].filter((label) => control(label));
    waits({ places: [linkedPlace({ view: "contacted", askedAt: at(20), askedVia: "CHAT" })] });
    await open("?open=mikko", { canCreateOrders: true });
    expect(steps()).toEqual(["Make the order"]);
    waits({ places: [linkedPlace({ view: "waiting" })] });
    await wait(6000);
    expect(steps()).toEqual(["Offer another day"]);
    waits({ places: [linkedPlace()] });
    await wait(6000);
    await press("Write");
    // A link to the phone's own app would leave the page.
    document.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await press("Text message");
    expect(sent("PATCH waiting-list/p1")).toEqual([{ action: "ASKED", expectedVersion: 7, via: "TEXT", otherDay: false }]);
    await press("Undo");
    expect(sent("PATCH waiting-list/p1")[1]).toEqual({ action: "KEEP_WAITING", expectedVersion: 8 });
  });

  it("puts what happened between the messages by time, and never among them for the server", async () => {
    find("mikko").messages = [message("m1", 185), message("m2", 60)];
    waits({ lines: [
      { id: "a", at: at(120), kind: "JOINED", wish: { productName: "Bilberry", wantedMl: 10000, fulfillmentDate: "2027-08-06" } }, { id: "b", at: at(30), kind: "ASKED", via: "TEXT" }, { id: "c", at: at(10), kind: "NO_ANSWER" },
    ] });
    await open("?open=mikko");
    expect([...document.querySelectorAll(".ui-inbox-log > ul > li:not(.ui-inbox-new-line)")].map((item) => item.querySelector("p")?.textContent ?? item.textContent)).toEqual(["Text m1", "Joined the waiting list: bilberry 10 L, 6 Aug", "Text m2", "Asked by text message", "No answer"]);
    expect(sent("PUT conversations/mikko/read")).toEqual([{ seen: "m2" }]);
  });

  it("adds the person with the form filled in, linked to this conversation", async () => {
    waits({});
    await open("?open=mikko", { products: formProducts });
    await press("Add to waiting list");
    expect(text()).toContain("The two are linked at once.");
    expect(text()).not.toContain("Came in by");
    await press("Add to the list");
    expect(sent("POST waiting-list")).toEqual([expect.objectContaining({ conversationId: "mikko", name: "Mikko Koski", phone: "+358 40 555 0131", language: "fi", productId: "blue", packageId: "five" })]);
    expect(sent("POST waiting-list")[0]).not.toHaveProperty("source");
    expect(text()).toContain("is on the waiting list");
  });
});
