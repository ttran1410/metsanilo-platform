// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatButton, ChatHost } from "@/app/[locale]/_looks/sato/chat";
import { ChatPlace, ChatVisitor, forgetChatForTests } from "@/app/[locale]/_shop/chat-place";
import { forgetChatMemoryForTests } from "@/app/[locale]/_shop/use-chat";
import type { ChatAnswer, ChatOpening } from "@/domain/chat";

const page = vi.hoisted(() => ({ path: "/en", search: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path, useSearchParams: () => new URLSearchParams(page.search), useRouter: () => ({ push: vi.fn() }) }));

const START: ChatOpening = {
  greeting: "Hello! I am an automatic assistant, not a person.", notice: null, contact: { phone: "+358401234567", email: null }, writeToStaff: null,
  questions: ["now", "price", "days", "pickup", "pay", "delivery"].map((topic) => ({ kind: "topic", topic, label: `Ask ${topic}` })) as ChatOpening["questions"],
};
const PAY: ChatAnswer = { topic: "pay", blocks: [{ kind: "text", text: "You don’t need to pay anything in advance." }], next: [{ kind: "link", page: "reserve", label: "Reserve berries" }], staff: false, askHelped: true };
const PICKUP: ChatAnswer = { topic: "pickup", blocks: [{ kind: "place", name: "Market", address: "Square 1", time: "16:00", note: null }], next: [], staff: false, askHelped: true };
const CAREFUL: ChatAnswer = { topic: null, blocks: [{ kind: "text", text: "A person always answers this." }], next: [], staff: true, askHelped: false };

let root: Root;
let sent: Array<{ url: string; body?: Record<string, unknown> }>;
let reply: (url: string) => Response | Promise<Response>;
const refused = (code: string, status: number) => Response.json({ code, message: "No", correlationId: "c" }, { status });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(page, { path: "/en", search: "" });
  sent = [];
  reply = (url) => Response.json({ data: url.includes("/start") ? START : url.includes("/feedback") ? {} : PAY });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = String(address);
    sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return reply(url);
  });
  // Below 960 px: the chat fills the screen.
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true }) as MediaQueryList);
  HTMLElement.prototype.scrollIntoView = () => undefined;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  forgetChatForTests();
  forgetChatMemoryForTests();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { for (let round = 0; round < 5; round++) await new Promise((resolve) => setTimeout(resolve, 5)); });
async function draw({ on = true, preview = false, locale = "en" as "fi" | "en", phone = "+358401234567" } = {}) {
  await act(async () => root.render(<ChatVisitor preview={preview}><ChatPlace on={on} locale={locale} phone={phone} email="">
    <main><h1>Page</h1></main><ChatButton place="bar" /><ChatHost />
  </ChatPlace></ChatVisitor>));
  await settle();
}
const opener = () => document.querySelector<HTMLButtonElement>("[data-chat-opener]");
const dialog = () => document.querySelector<HTMLDialogElement>("#sato-chat");
const input = () => document.querySelector<HTMLInputElement>("#sato-chat-question")!;
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, a")].findLast((item) => item.textContent?.trim() === name);
async function press(name: string) {
  const found = button(name);
  expect(found, name).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
async function openChat() {
  await act(async () => opener()!.click());
  // The window's code comes with the first press.
  await vi.waitFor(() => expect(dialog()?.open).toBe(true));
  await settle();
}
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function send() {
  await act(async () => input().form!.requestSubmit());
  await settle();
}
const problem = () => document.querySelector(".sato-chat-problem")!.textContent;
const log = () => document.querySelector("[role=log]")!.textContent;

describe("the button (#1200)", () => {
  it("is not there while the chat is off, and loads nothing", async () => {
    await draw({ on: false });
    expect(opener()).toBeNull();
    expect(sent).toEqual([]);
  });

  it("is there in a preview of a look also while the chat is off", async () => {
    await draw({ on: false, preview: true });
    expect(opener()!.textContent).toBe("Ask us");
  });

  it("loads the window only when it is pressed", async () => {
    await draw();
    expect(dialog()).toBeNull();
    expect(sent).toEqual([]);
    await openChat();
    expect(dialog()!.open).toBe(true);
    expect(sent.map(({ url }) => url)).toEqual(["/api/public/chat/start?locale=en"]);
  });
});

describe("the window (#1200)", () => {
  it("says first that it is automatic, with six questions and a way to call, and takes the focus to its heading", async () => {
    await draw();
    await openChat();
    expect(document.activeElement?.id).toBe("sato-chat-title");
    expect(dialog()!.getAttribute("aria-describedby")).toBe("sato-chat-greeting");
    expect(document.getElementById("sato-chat-greeting")!.textContent).toContain("automatic assistant, not a person");
    expect(document.querySelectorAll(".sato-chat-next button")).toHaveLength(6);
    expect(button("Call")!.getAttribute("href")).toBe("tel:+358401234567");
    expect(document.querySelector("[role=log]")!.getAttribute("aria-live")).toBe("polite");
  });

  it("closes with Escape and with Close, and gives the focus back to the button", async () => {
    await draw();
    await openChat();
    await act(async () => dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()!.open).toBe(false);
    expect(document.activeElement).toBe(opener());
    await openChat();
    await press("Close");
    expect([dialog()!.open, document.activeElement === opener()]).toEqual([false, true]);
  });

  it("sends with Enter, shows the question with its answer, and keeps the conversation when it opens again", async () => {
    await draw();
    await openChat();
    await type("How do I pay?");
    await send();
    expect(sent.at(-1)).toEqual({ url: "/api/public/chat/questions", body: { locale: "en", question: "How do I pay?" } });
    expect(log()).toContain("You: How do I pay?");
    expect(log()).toContain("You don’t need to pay anything in advance.");
    expect(input().value).toBe("");
    await press("Close");
    await openChat();
    expect(log()).toContain("How do I pay?");
    expect(sent.filter(({ url }) => url.includes("/start"))).toHaveLength(1);
  });

  it.each([["en", "Square 1, by 16:00"], ["fi", "Square 1, klo 16.00 mennessä"]] as const)("says in %s that the pickup time is the latest one (#1421)", async (locale, place) => {
    reply = (url) => Response.json({ data: url.includes("/start") ? START : PICKUP });
    await draw({ locale });
    await openChat();
    await press("Ask pickup");
    expect(dialog()!.textContent).toContain(place);
  });

  it("shows an answer that comes after the customer moved to another page, and sends nothing twice", async () => {
    let release = () => {};
    reply = (url) => url.includes("/questions") ? new Promise((resolve) => { release = () => resolve(Response.json({ data: PAY })); }) : Response.json({ data: START });
    await draw();
    await openChat();
    await type("How do I pay?");
    await send();
    // Every page draws its own frame: the window is drawn again while the answer is on its way.
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await draw();
    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    await send();
    expect(sent.filter(({ url }) => url.includes("/questions"))).toHaveLength(1);
    await act(async () => release());
    await settle();
    expect([log(), input().value]).toEqual([expect.stringMatching(/How do I pay\?.*pay anything in advance/), ""]);
  });

  it("sends a topic button with its label as the customer's words", async () => {
    await draw();
    await openChat();
    await press("Ask pay");
    expect(sent.at(-1)!.body).toEqual({ locale: "en", topic: "pay" });
    expect(log()).toContain("You: Ask pay");
  });

  it("keeps the text and says why when nothing was sent: no connection, too many, the chat turned off, anything else", async () => {
    await draw();
    await openChat();
    const cases: Array<[() => Response | Promise<Response>, string]> = [
      [() => { throw new TypeError("Failed to fetch"); }, "No connection. Your message is kept, and you can send it again soon."],
      [() => refused("TOO_MANY_REQUESTS", 429), "Your message was not sent. Too many came from your connection in a short time. What you wrote is kept. Call +358 40 123 4567, or try again in a while."],
      [() => refused("CHAT_OFF", 409), "The chat is closed right now. Call or send a message, and we will help."],
      [() => refused("INTERNAL_ERROR", 500), "Your message could not be sent. What you wrote is kept. Try again in a while."],
    ];
    for (const [answer, said] of cases) {
      reply = answer;
      await type("Do you have gift cards?");
      await send();
      expect(problem()).toContain(said);
      expect(input().value).toBe("Do you have gift cards?");
      expect(log()).not.toContain("gift cards");
    }
    reply = () => Response.json({ data: PAY });
    await send();
    expect([problem(), input().value]).toEqual(["", ""]);
  });

  it("offers to call or send a message when a person answers, and after No", async () => {
    await draw();
    await openChat();
    reply = () => Response.json({ data: CAREFUL });
    await type("The berries were mouldy");
    await send();
    expect(button("Send a message")!.getAttribute("href")).toBe("sms:+358401234567");
    reply = () => Response.json({ data: PAY });
    await press("Ask pay");
    await press("No");
    expect(log()).toContain("Sorry. Call or send a message, and we will help.");
    expect(sent.at(-1)).toEqual({ url: "/api/public/chat/feedback", body: { locale: "en", topic: "pay", helped: false } });
  });

  it("links to the page Become a picker (#1471)", async () => {
    reply = (url) => Response.json({ data: url.includes("/start") ? START : { ...PAY, next: [{ kind: "link", page: "picker", label: "Become a picker" }] } });
    await draw();
    await openChat();
    await press("Ask pay");
    expect(button("Become a picker")!.getAttribute("href")).toBe("/en/become-a-picker");
  });

  it("closes for a link in an answer and leaves the focus to the new page", async () => {
    await draw();
    await openChat();
    await press("Ask pay");
    const link = button("Reserve berries")!;
    expect(link.getAttribute("href")).toBe("/en/reserve");
    link.addEventListener("click", (event) => event.preventDefault());
    await act(async () => link.click());
    expect(dialog()!.open).toBe(false);
    expect(document.activeElement).not.toBe(opener());
  });

  it("words the waiting list button in the page's language and links to the form of that day (#1196)", async () => {
    reply = (url) => Response.json({ data: url.includes("/start") ? START : { ...PAY, next: [{ kind: "wait", productId: "blue", packageId: "blue-10", date: "2027-08-06" }, { kind: "wait", productId: "lingon", packageId: "lingon-10", date: null, coming: true }] } });
    await draw({ locale: "fi" });
    await openChat();
    await press("Ask pay");
    const link = button("Ilmoita minulle, jos perjantai 6.8. vapautuu")!;
    expect(link.getAttribute("href")).toBe("/fi/reserve?product=blue&package=blue-10&wait=2027-08-06");
    expect(button("Ilmoita minulle, kun sato alkaa")!.getAttribute("href")).toBe("/fi/reserve?product=lingon&package=lingon-10&wait=new");
    link.addEventListener("click", (event) => event.preventDefault());
    await act(async () => link.click());
    expect(dialog()!.open).toBe(false);
  });

  it("gives the heading the focus for a link to the page the customer is on, also when only the query changes", async () => {
    const heading = () => document.querySelector("main h1");
    const follow = async (name: string) => {
      const link = button(name)!;
      link.addEventListener("click", (event) => event.preventDefault());
      await act(async () => link.click());
      await settle();
    };
    window.history.replaceState(null, "", "/en/reserve");
    page.path = "/en/reserve";
    await draw();
    await openChat();
    await press("Ask pay");
    await follow("Reserve berries");
    expect([dialog()!.open, document.activeElement === heading()]).toEqual([false, true]);

    reply = (url) => Response.json({ data: url.includes("/start") ? START : { ...PAY, next: [{ kind: "link", page: "reserve", productId: "blue", label: "Reserve bilberries" }] } });
    await openChat();
    await press("Ask pay");
    await follow("Reserve bilberries");
    expect(document.activeElement === heading()).toBe(false);
    page.search = "product=blue";
    await draw();
    expect(document.activeElement === heading()).toBe(true);
  });

  it("answers in a preview without saving anything: questions say so, and Did this help sends nothing", async () => {
    await draw({ on: false, preview: true });
    await openChat();
    expect(sent[0].url).toBe("/api/public/chat/start?locale=en&preview=1");
    await press("Ask pay");
    expect(sent.at(-1)!.body).toEqual({ locale: "en", topic: "pay", preview: true });
    await press("Yes");
    expect(log()).toContain("Thank you! Good to hear.");
    expect(sent.some(({ url }) => url.includes("/feedback"))).toBe(false);
  });

  it("keeps the old answers in their language and speaks the page's language after a change", async () => {
    await draw();
    await openChat();
    await press("Ask pay");
    await draw({ locale: "fi" });
    expect(button("Sulje")).toBeDefined();
    expect(log()).toContain("You don’t need to pay anything in advance.");
    await press("Ask now");
    expect(sent.at(-1)!.body).toMatchObject({ locale: "fi" });
  });
});
