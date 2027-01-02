// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatButton, ChatHost } from "@/app/[locale]/_looks/sato/chat";
import { ChatPlace, ChatVisitor, forgetChatForTests } from "@/app/[locale]/_shop/chat-place";
import { forgetChatMemoryForTests } from "@/app/[locale]/_shop/use-chat";
import { forgetConversationForTests } from "@/app/[locale]/_shop/use-conversation";
import type { VisitorConversation } from "@/domain/inbox/visitor";

vi.mock("next/navigation", () => ({ usePathname: () => "/en", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }));

const START = { greeting: "Hello! I am an automatic assistant.", notice: null, contact: { phone: "+358401234567", email: null }, questions: [{ kind: "topic", topic: "pay", label: "Ask pay" }], writeToStaff: { country: "FI", promise: { fi: "Vastaamme kahdessa päivässä.", en: "We answer in two days." } } };
const PAY = { topic: "pay", blocks: [{ kind: "text", text: "Pay when you collect." }], next: [], staff: false, askHelped: true };
const CAREFUL = { topic: null, blocks: [{ kind: "text", text: "A person always answers this." }], next: [], staff: true, askHelped: false };
const mine = { id: "m1", from: "CUSTOMER" as const, text: "Can my son collect them?", sentAt: "2027-07-10T09:00:00.000Z" };
const theirs = { id: "m2", from: "STAFF" as const, text: "Yes, he can.", sentAt: "2027-07-10T09:01:00.000Z" };
const talk = (messages: VisitorConversation["messages"], patch: Partial<VisitorConversation> = {}): VisitorConversation => ({ messages, unseen: 0, canWrite: true, late: false, ...patch });

type Call = { method: string; url: string; body?: Record<string, unknown> };
let root: Root;
let sent: Call[];
let conversation: VisitorConversation | null;
let instead: (call: Call) => Response | Promise<Response> | undefined;
let start: object;
let shown: "visible" | "hidden";
const refused = (code: string, status: number, fieldErrors?: object) => Response.json({ code, message: "No", correlationId: "c", fieldErrors }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = []; conversation = null; instead = () => undefined; start = START; shown = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shown);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const call = { method: init?.method ?? "GET", url: String(address).replace("/api/public/chat/", ""), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(call);
    const other = instead(call);
    if (other) return other;
    if (call.url.startsWith("start")) return Response.json({ data: start });
    if (call.url === "questions") return Response.json({ data: PAY });
    if (call.url === "conversations") conversation = talk([mine]);
    if (!conversation) return refused("CONVERSATION_ENDED", 404);
    if (call.method === "DELETE") conversation = null;
    return Response.json({ data: call.url.endsWith("/seen") ? null : conversation });
  });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true }) as MediaQueryList);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  forgetChatForTests(); forgetChatMemoryForTests(); forgetConversationForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { for (let round = 0; round < 30; round++) await Promise.resolve(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function draw({ wrote = false, preview = false, locale = "en" as "fi" | "en" } = {}) {
  await act(async () => root.render(<ChatVisitor preview={preview} wrote={wrote}><ChatPlace on locale={locale} phone="+358401234567" email="">
    <main><h1>Page</h1></main><ChatButton place="bar" /><ChatHost />
  </ChatPlace></ChatVisitor>));
  await settle();
}
const opener = () => document.querySelector<HTMLButtonElement>("[data-chat-opener]")!;
const dialog = () => document.querySelector<HTMLDialogElement>("#sato-chat")!;
const text = () => dialog().textContent!;
const button = (name: string) => [...dialog().querySelectorAll<HTMLElement>("button, a")].findLast((item) => item.textContent?.trim() === name);
async function press(name: string) {
  expect(button(name), name).toBeDefined();
  await act(async () => button(name)!.click());
  await settle();
}
async function open() {
  await act(async () => opener().click());
  await vi.waitFor(() => expect(dialog()?.open).toBe(true));
  await settle();
}
const box = (id: string) => document.getElementById(`sato-chat-${id}`) as HTMLInputElement;
async function type(id: string, value: string) {
  await act(async () => {
    const element = box(id);
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function fill() { await type("message", mine.text); await type("phone", "0405550110"); await type("name", "Aino Laine"); }
async function sendWith(id: string) { await act(async () => box(id).form!.requestSubmit()); await settle(); }
const asks = () => sent.filter(({ method, url }) => method === "GET" && url === "conversation").length;
const posts = (url: string) => sent.filter((call) => call.url === url && call.method === "POST");

describe("writing to staff (#1205)", () => {
  it("is not offered while messages to staff are off", async () => {
    start = { ...START, writeToStaff: null };
    await draw();
    await open();
    expect(button("Write to our staff")).toBeUndefined();
    instead = ({ url }) => url === "questions" ? Response.json({ data: CAREFUL }) : undefined;
    await press("Ask pay");
    expect(button("Send a message")).toBeDefined();
  });

  it("is always there, and the main step when a person answers and after No", async () => {
    await draw();
    await open();
    expect(button("Write to our staff")!.className).toBe("sato-chat-link");
    await press("Ask pay");
    await press("No");
    expect(text()).toContain("Sorry. Write to our staff, and we will help.");
    instead = ({ url }) => url === "questions" ? Response.json({ data: CAREFUL }) : undefined;
    await press("Ask pay");
    expect(dialog().querySelectorAll(".sato-contact-buttons .sato-button:not(.sato-quiet)")).toHaveLength(2);
  });

  it("needs all three, says what is missing and goes to the first of them, also when the shop refuses the number", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    expect(document.activeElement?.textContent).toBe("Write to our staff");
    await sendWith("message");
    for (const line of ["Write a message", "Enter a phone number, such as", "Enter your name"]) expect(text()).toContain(line);
    expect(document.activeElement).toBe(box("message"));
    expect(posts("conversations")).toEqual([]);
    await fill();
    expect(dialog().querySelectorAll(".sato-error")).toHaveLength(0);
    instead = ({ url }) => url === "conversations" ? refused("VALIDATION_ERROR", 422, { mobile: "PHONE_TOO_SHORT" }) : undefined;
    await sendWith("message");
    expect(text()).toContain("The number is too short. Please check it.");
    expect([document.activeElement?.id, box("message").value]).toEqual(["sato-chat-phone", mine.text]);
  });

  it("sends what was asked before with its topic, never an answer, and shows what happens next", async () => {
    await draw();
    await open();
    await press("Ask pay");
    await press("Write to our staff");
    expect(text()).toContain("Our staff also see what you asked the assistant.");
    await fill();
    await sendWith("message");
    const [{ body }] = posts("conversations");
    expect(body).toMatchObject({ message: mine.text, name: "Aino Laine", phone: expect.stringContaining("555"), trail: [{ question: "Ask pay", topic: "pay" }], locale: "en" });
    expect(body!.visitorKey).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(body)).not.toContain("Pay when you collect");
    expect(text()).toContain("Your message has been sent");
    expect(text()).toContain("we call or text +358 40 555 0110.");
    expect(dialog().querySelector("[aria-current]")!.textContent).toBe("Messages");
  });

  it("says the page's language with a later message too (#1376)", async () => {
    conversation = talk([mine, theirs]);
    await draw({ wrote: true, locale: "fi" });
    await open();
    await type("next", "Kiitos!");
    await sendWith("next");
    expect(posts("conversation/messages")[0].body).toMatchObject({ message: "Kiitos!", locale: "fi" });
  });

  it("sends the same keys again after a lost answer, and new ones for other words", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    instead = ({ url }) => { if (url === "conversations") throw new TypeError("Failed to fetch"); return undefined; };
    await sendWith("message");
    expect(text()).toContain("No connection. Your message is kept, and you can send it again soon.");
    await sendWith("message");
    await type("message", "Something else");
    instead = () => undefined;
    await sendWith("message");
    const keys = posts("conversations").map(({ body }) => [body!.visitorKey, body!.idempotencyKey].join());
    expect([keys[1] === keys[0], keys[2] === keys[0]]).toEqual([true, false]);
  });

  it("presses twice, sends once", async () => {
    let release = () => {};
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    instead = ({ url }) => url === "conversations" ? new Promise((resolve) => { release = () => resolve(Response.json({ data: talk([mine]) })); }) : undefined;
    await sendWith("message");
    expect([button("Sending…")!.getAttribute("aria-disabled"), box("name").readOnly]).toEqual(["true", true]);
    await sendWith("message");
    expect(posts("conversations")).toHaveLength(1);
    await act(async () => release());
    await settle();
  });

  it("keeps the text and shows the phone number when messages are turned off meanwhile, in the form and in the conversation", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    instead = ({ url, method }) => method === "POST" && url !== "conversation/seen" ? refused("CHAT_OFF", 409) : undefined;
    await sendWith("message");
    expect(text()).toContain("You can't write here any more. Call us: +358 40 123 4567");
    expect([box("message").value, box("name").value]).toEqual([mine.text, "Aino Laine"]);
    instead = () => undefined;
    await sendWith("message");
    await type("next", "One more thing");
    instead = ({ url }) => url === "conversation/messages" ? refused("CHAT_OFF", 409) : undefined;
    await sendWith("next");
    expect(text()).toContain("You can't write here any more. Call us: +358 40 123 4567");
    expect([box("next").value, box("next").readOnly]).toEqual(["One more thing", true]);
  });

  it("sends nothing in a preview", async () => {
    await draw({ preview: true, wrote: true });
    await open();
    await press("Write to our staff");
    await fill();
    await sendWith("message");
    expect(text()).toContain("This is a preview. Nothing is sent.");
    expect(sent.filter(({ url }) => url.startsWith("conversation"))).toEqual([]);
  });
});

describe("when nobody has answered for 2 hours (#1438)", () => {
  it.each([["en", "We have not answered yet.You can close the page: we call or text you."], ["fi", "Emme ole vielä vastanneet.Voit sulkea sivun: soitamme tai lähetämme tekstiviestin."]] as const)("says so in the open chat until staff answer (%s)", async (locale, words) => {
    conversation = talk([mine]);
    await draw({ wrote: true, locale });
    await open();
    expect(text()).not.toContain(words);
    conversation = talk([mine], { late: true });
    await pass(60_000);
    expect(text()).toContain(words);
    conversation = talk([mine, theirs], { unseen: 1 });
    await pass(60_000);
    expect(text()).not.toContain(words);
  });
});

describe("answers (#1205)", () => {
  it("asks nothing for a visitor who never wrote, and once on each page for one who did, with '1 new' on the button", async () => {
    await draw();
    await pass(120_000);
    expect(asks()).toBe(0);
    conversation = talk([mine, theirs], { unseen: 1 });
    await draw({ wrote: true });
    expect(opener().textContent).toBe("Ask us1 new");
    await pass(600_000);
    expect(asks()).toBe(1);
    // Closed, nothing is marked as seen.
    expect(posts("conversation/seen")).toEqual([]);
    await open();
    expect(text()).toContain("Our staffYes, he can.");
    expect(posts("conversation/seen").map(({ body }) => body)).toEqual([{ messageId: "m2" }]);
    expect(dialog().querySelector("em")).toBeNull();
  });

  it("asks every 5 seconds for 2 minutes, then 15 until 10 minutes, then 60, and from 5 again after a new message", async () => {
    conversation = talk([mine]);
    await draw({ wrote: true });
    await open();
    const during = async (ms: number) => { const before = asks(); await pass(ms); return asks() - before; };
    // The window asked when it opened, just before.
    expect(await during(120_000)).toBe(24);
    expect(await during(480_000)).toBe(32);
    expect(await during(600_000)).toBe(10);
    conversation = talk([mine, theirs], { unseen: 1 });
    await pass(60_000);
    expect(await during(30_000)).toBe(6);
  });

  it("asks nothing while the page is hidden or the window closed, and at once when the customer is back", async () => {
    conversation = talk([mine]);
    await draw({ wrote: true });
    await open();
    const flip = (next: typeof shown) => act(async () => { shown = next; document.dispatchEvent(new Event("visibilitychange")); });
    await flip("hidden");
    let before = asks();
    conversation = talk([mine, theirs], { unseen: 1 });
    await pass(600_000);
    expect(asks()).toBe(before);
    expect(posts("conversation/seen")).toEqual([]);
    await flip("visible");
    await settle();
    expect(asks()).toBe(before + 1);
    expect(text()).toContain("Yes, he can.");
    expect(posts("conversation/seen")).toHaveLength(1);
    await press("Close");
    before = asks();
    await pass(600_000);
    expect(asks()).toBe(before);
  });

  it("does not mark an answer as seen while the customer looks at the assistant", async () => {
    conversation = talk([mine]);
    await draw({ wrote: true });
    await open();
    await press("Assistant");
    conversation = talk([mine, theirs], { unseen: 1 });
    await pass(5_000);
    expect(button("Messages1 new")).toBeDefined();
    expect(posts("conversation/seen")).toEqual([]);
    await press("Messages1 new");
    expect(posts("conversation/seen")).toHaveLength(1);
  });

  it("asks before it ends the chat on the device, and then forgets the person", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    await sendWith("message");
    await press("End the chat on this device");
    expect(text()).toContain("You will no longer see the messages on this device.");
    await press("Keep the chat");
    expect(sent.some(({ method }) => method === "DELETE")).toBe(false);
    await press("End the chat on this device");
    await press("End");
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", url: "conversation" });
    expect(text()).not.toContain(mine.text);
    expect(button("Messages")).toBeUndefined();
    await press("Write to our staff");
    expect([box("message").value, box("phone").value, box("name").value]).toEqual(["", "", ""]);
    const before = asks();
    await pass(60_000);
    expect(asks()).toBe(before);
  });

  it("says so when the chat has ended in another tab, and keeps the text for a new one", async () => {
    conversation = talk([mine]);
    await draw({ wrote: true });
    await open();
    await type("next", "Still there?");
    conversation = null;
    await sendWith("next");
    expect(text()).toContain("The chat has ended on this device. You can start a new one. What you wrote is kept.");
    expect(box("message").value).toBe("Still there?");
    expect(document.activeElement?.textContent).toBe("Write to our staff");
  });

  it("keeps the text also when the chat ends while the customer looks at the assistant", async () => {
    conversation = talk([mine]);
    await draw({ wrote: true });
    await open();
    await type("next", "Still there?");
    await press("Assistant");
    conversation = null;
    await pass(5_000);
    expect(button("Messages")).toBeUndefined();
    await press("Write to our staff");
    expect(box("message").value).toBe("Still there?");
  });

  it("offers no writing in the assistant's answers while the customer can only read", async () => {
    conversation = talk([mine], { canWrite: false });
    await draw({ wrote: true });
    await open();
    await press("Assistant");
    expect(button("Write to our staff")).toBeUndefined();
    expect(button("Messages")).toBeDefined();
  });

  it("makes the shop's own address in an answer a link, and no other (#1376)", async () => {
    const own = `${window.location.origin}/en/order/made-up-secret`;
    conversation = talk([mine, { ...theirs, text: `You can find the details here: ${own} or https://elsewhere.example/x.` }]);
    await draw({ wrote: true });
    await open();
    expect([...dialog().querySelectorAll(".sato-chat-answer a")].map((link) => [link.getAttribute("href"), link.textContent])).toEqual([[own, own]]);
    expect(text()).toContain(`${own} or https://elsewhere.example/x.`);
  });

  it("opens the conversation that another tab started instead of making a second one", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    conversation = talk([{ ...mine, text: "From the other tab" }]);
    instead = ({ url }) => url === "conversations" ? refused("CONVERSATION_OPEN", 409) : undefined;
    await sendWith("message");
    expect(text()).toContain("From the other tab");
    expect(box("next").value).toBe(mine.text);
    expect(document.activeElement?.getAttribute("role")).toBe("log");
  });

  it("shows the text also when that conversation cannot be read at once, and asks again", async () => {
    await draw();
    await open();
    await press("Write to our staff");
    await fill();
    conversation = talk([{ ...mine, text: "From the other tab" }]);
    instead = ({ url, method }) => url === "conversations" ? refused("CONVERSATION_OPEN", 409) : method === "GET" ? refused("INTERNAL_ERROR", 500) : undefined;
    await sendWith("message");
    expect(box("next").value).toBe(mine.text);
    instead = () => undefined;
    await pass(5_000);
    expect(text()).toContain("From the other tab");
  });
});
