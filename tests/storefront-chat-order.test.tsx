// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatButton, ChatHost } from "@/app/[locale]/_looks/sato/chat";
import { OrderWords } from "@/app/[locale]/_looks/sato/chat-order";
import { askStaffText, dayText, sizesText } from "@/app/[locale]/_shop/chat-order-words";
import { ChatPlace, ChatVisitor, forgetChatForTests } from "@/app/[locale]/_shop/chat-place";
import { forgetChatMemoryForTests } from "@/app/[locale]/_shop/use-chat";
import { forgetConversationForTests } from "@/app/[locale]/_shop/use-conversation";
import type { ChatAnswer, OrderDraft, OrderTurn } from "@/domain/chat";
import { withoutRandomDigits } from "./without-random-digits";

vi.mock("next/navigation", () => ({ usePathname: () => "/en", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }));

const THURSDAY = "2027-08-05", SATURDAY = "2027-08-07";
const FULL: OrderDraft = { productId: "mu", volumeMl: 20_000, date: THURSDAY, method: "PICKUP" };
const pickup = { name: "Market", address: "Square 1", instructions: "", time: "16:00" };
const berry = { name: "Bilberry", size: { packageId: "mu-10", packageMl: 10_000, quantity: 2, priceCents: 9400 } };
const NOTHING: ChatAnswer = { topic: null, blocks: [], next: [], staff: false, askHelped: false };
/** What the shop asks next, by what is missing. */
function turnFor(draft: OrderDraft): OrderTurn {
  const base = { draft, notes: [], berry };
  if (!draft.productId) return { ...base, berry: undefined, step: "berry", berries: [{ productId: "mu", name: "Bilberry" }, { productId: "pu", name: "Lingonberry" }] };
  if (!draft.volumeMl) return { ...base, step: "amount", amounts: [{ volumeMl: 10_000, priceCents: 4700 }, { volumeMl: 20_000, priceCents: 9400 }] };
  if (!draft.date) return { ...base, step: "day", days: [{ date: THURSDAY, remainingMl: 40_000 }, { date: SATURDAY, remainingMl: 20_000 }], more: false };
  if (!draft.method) return { ...base, step: "method", pickup };
  return { ...base, step: "details", pickup, paymentMethods: ["CASH"], country: "FI", usualCity: "Pori" };
}
const receipt = { publicReference: "R-1234567890", productName: "Bilberry", itemSubtotalCents: 9400, volumeMl: 20_000, fulfillmentDate: THURSDAY, pickup, linkPath: "/en/order/secret" };

let root: Root;
let sent: Array<{ url: string; body: Record<string, unknown> }>;
let steps: (body: { draft?: OrderDraft; question?: string }) => ChatAnswer | Response;
let orders: () => Response | Promise<Response>;
/** What the shop sells now, read after a refusal. */
let catalog: () => Response;
const refused = (code: string, status: number, fieldErrors?: object) => Response.json({ code, message: "No", correlationId: "c", fieldErrors }, { status });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  steps = ({ draft = FULL }) => ({ ...NOTHING, order: turnFor(draft) });
  orders = () => Response.json({ data: receipt }, { status: 201 });
  catalog = () => Response.json({}, { status: 500 });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = String(address), body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.startsWith("/api/public/catalog?")) return catalog();
    sent.push({ url, body });
    if (url.includes("/start")) return Response.json({ data: { greeting: "Hello", notice: null, contact: { phone: null, email: null }, questions: [], writeToStaff: { country: "FI", promise: { fi: "", en: "" } } } });
    if (url.endsWith("/orders")) return orders();
    if (url.includes("/conversation")) return Response.json({ data: { messages: [], unseen: 0, canWrite: true } });
    const reply = steps(body);
    return reply instanceof Response ? reply : Response.json({ data: reply });
  });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true }) as MediaQueryList);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  forgetChatForTests(); forgetChatMemoryForTests(); forgetConversationForTests();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { for (let round = 0; round < 5; round++) await new Promise((resolve) => setTimeout(resolve, 5)); });
async function open({ preview = false } = {}) {
  await act(async () => root.render(<ChatVisitor preview={preview}><ChatPlace on locale="en" phone="+358401234567" email=""><ChatButton place="bar" /><ChatHost /></ChatPlace></ChatVisitor>));
  await act(async () => document.querySelector<HTMLButtonElement>("[data-chat-opener]")!.click());
  await vi.waitFor(() => expect(document.querySelector<HTMLDialogElement>("#sato-chat")?.open).toBe(true));
  await settle();
}
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("#sato-chat :is(button, a)")].findLast((item) => (item.getAttribute("aria-label") ?? item.textContent)?.trim() === name);
async function press(name: string, times = 1) {
  const found = named(name);
  expect(found, name).toBeDefined();
  await act(async () => { for (let count = 0; count < times; count++) found!.click(); });
  await settle();
}
async function fill(selector: string, text: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const questionField = () => document.querySelector<HTMLInputElement>("#sato-chat-question");
async function say(text: string) {
  await fill("#sato-chat-question", text);
  await act(async () => questionField()!.form!.requestSubmit());
  await settle();
}
const log = () => document.querySelector("[role=log]")!.textContent!;
/** What stays in view while the summary scrolls. */
const lastPart = () => document.querySelector(".sato-chat-last")?.textContent;
const heading = () => document.querySelector("[data-step]")?.textContent;
const sentOrders = () => sent.filter(({ url }) => url.endsWith("/orders")).map(({ body }) => body);
const SEND = "Send reservation request";
async function toSummary() {
  await say("20 litres of bilberries for Thursday, I collect");
  // After the first one, the name and number are still there.
  if (!questionField()) {
    await fill("#sato-order-customerName", "Aino Laine");
    await fill("#sato-order-mobile", "040 555 0110");
    await press("Continue");
  }
  expect(heading()).toBe("Is everything right?");
}

describe("a reservation in the chat window (#1210)", () => {
  it("asks one fact at a time and sends nothing before the last button", async () => {
    await open();
    steps = ({ draft = {} }) => ({ ...NOTHING, order: turnFor(draft) });
    await say("I want to order berries");
    expect(heading()).toBe("Which berry would you like?");
    for (const [name, next] of [["Bilberry", "How much?"], ["20 l, €94", "For which day?"], ["Thu 5 Aug", "Do you collect"], ["I collect them", "Who is it for?"]]) {
      await press(name);
      expect(heading()).toContain(next);
      expect(document.activeElement?.textContent).toBe(heading());
    }
    expect(sent.at(-1)!.body).toEqual({ locale: "en", draft: FULL });
    expect(sentOrders()).toEqual([]);
  });

  it("hides the question field while the name is asked, and never sends a name as a question", async () => {
    await open();
    await say("20 litres of bilberries for Thursday, I collect");
    expect(questionField()).toBeNull();
    await press("Continue");
    expect(document.activeElement?.id).toBe("sato-order-customerName");
    expect(log()).toContain("Enter your name");
    await fill("#sato-order-customerName", "Aino Laine");
    await fill("#sato-order-mobile", "040 555 0110");
    await press("Continue");
    expect(questionField()).not.toBeNull();
    expect(withoutRandomDigits(sent)).not.toMatch(/Aino|555/);
    expect(document.querySelector("dl")!.textContent).toMatch(/Bilberry, 20 l.*Thursday 5 August.*Market, Square 1, by 16:00.*Aino Laine/);
    // The price stays in view with the button, before it, and is said once.
    expect(lastPart()).toBe(`Price €94${SEND}`);
    expect(document.querySelector(".sato-chat-order")!.textContent!.split("€94")).toHaveLength(2);
  });

  it("makes one reservation when the button is pressed twice, and shows the page's confirmation", async () => {
    await open();
    await toSummary();
    await press(SEND, 2);
    expect(sentOrders()).toEqual([{ locale: "en", productId: "mu", packageId: "mu-10", quantity: 2, fulfillmentDate: THURSDAY, fulfillmentMethod: "PICKUP", customerName: "Aino Laine", mobile: "+358405550110", idempotencyKey: expect.any(String), shownSubtotalCents: 9400, shownVolumeMl: 20_000 }]);
    for (const text of ["Your request has been sent", "R-1234567890", "2 × 10 l bucket (20 l)", "What happens next?"]) expect(log()).toContain(text);
    expect(named("Open the page") ?? document.querySelector(".sato-own-page a")).toHaveProperty("href", expect.stringContaining("/en/order/secret"));
    expect(document.querySelector("dl")).toBeNull();
    // The next one is another reservation. Who they are is kept.
    steps = ({ draft = {} }) => ({ ...NOTHING, order: turnFor({ ...FULL, ...draft }) });
    await press("Reserve another berry");
    await press(SEND);
    expect(new Set(sentOrders().map(({ idempotencyKey }) => idempotencyKey)).size).toBe(2);
  });

  it("sends again with the same key after a lost answer, also after a change, and says so when stopped", async () => {
    await open();
    await toSummary();
    orders = () => { throw new TypeError("offline"); };
    await press(SEND);
    expect(log()).toContain("We did not get an answer");
    await press("Change: Day");
    // The summary that was left makes no empty answer.
    expect([...document.querySelectorAll(".sato-chat-answer")].filter((item) => item.textContent === "Assistant")).toEqual([]);
    await press("Sat 7 Aug");
    orders = () => refused("IDEMPOTENCY_CONFLICT", 409);
    await press(SEND);
    const [first, second] = sentOrders();
    expect([second.idempotencyKey, second.fulfillmentDate]).toEqual([first.idempotencyKey, SATURDAY]);
    expect(log()).toContain("We may already have your reservation");
    expect(named(SEND)).toBeUndefined();
    // Without the button the price is in the list.
    expect([lastPart(), document.querySelector("dl")!.textContent]).toEqual([undefined, expect.stringContaining("Price€94")]);
    await press("Stop reserving");
    expect(log()).not.toContain("Nothing was saved");
    // They were told, so the next one is meant.
    await toSummary();
    await press(SEND);
    expect(sentOrders()[2].idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it.each([["the button", () => press("Stop reserving")], ["a typed “stop”", async () => {
    const before = steps;
    steps = () => ({ ...NOTHING, orderStopped: true });
    await say("stop");
    steps = before;
  }], ["a complaint", async () => {
    const before = steps;
    steps = () => ({ ...NOTHING, blocks: [{ kind: "text", text: "Our staff will help you." }], staff: true });
    await say("The berries were mouldy");
    steps = before;
  }]])("does not say that nothing was saved when %s stops it after a lost answer, and the next one keeps the key", async (_, stop) => {
    await open();
    await toSummary();
    orders = () => { throw new TypeError("offline"); };
    await press(SEND);
    await stop();
    expect(log()).toContain("We may already have your reservation");
    expect(log()).not.toContain("Nothing was saved");
    // A question between them changes nothing.
    const before = steps;
    steps = () => ({ ...NOTHING, topic: "pay", blocks: [{ kind: "text", text: "You pay nothing in advance." }] });
    await say("How do I pay?");
    steps = before;
    orders = () => Response.json({ data: receipt }, { status: 201 });
    await say("20 litres of bilberries for Thursday, I collect");
    await press(SEND);
    steps = ({ draft = {} }) => ({ ...NOTHING, order: turnFor({ ...FULL, ...draft }) });
    await press("Reserve another berry");
    await press(SEND);
    const [lost, again, another] = sentOrders().map(({ idempotencyKey }) => idempotencyKey);
    expect(again).toBe(lost);
    expect(another).not.toBe(lost);
  });

  it("keeps everything and asks for another day when the day fills up, with a message to staff ready", async () => {
    await open();
    await toSummary();
    orders = () => refused("CAPACITY_CHANGED", 409);
    steps = ({ draft = {} }) => {
      if (draft.date === SATURDAY) return { ...NOTHING, order: turnFor(draft) };
      const turn = turnFor({ ...draft, date: undefined, missedDate: THURSDAY }) as Extract<OrderTurn, { step: "day" }>;
      return { ...NOTHING, order: { ...turn, days: [{ date: SATURDAY, remainingMl: 20_000 }], notes: [{ kind: "day", date: THURSDAY, remainingMl: 0, reason: "full", again: false }], wait: { productId: "mu", packageId: "mu-10", date: THURSDAY } } };
    };
    await press(SEND);
    expect(log()).toContain("Thu 5 Aug just filled up");
    expect(log()).not.toContain("is not free");
    expect(named("Tell me if Thursday 5 Aug frees up")!.getAttribute("href")).toBe(`/en/reserve?product=mu&package=mu-10&wait=${THURSDAY}`);
    await press("Sat 7 Aug");
    expect(heading()).toBe("Is everything right?");
    expect(log()).toContain("Aino Laine");
    await press("Change: Day");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".sato-chat-next button")].findLast((item) => item.textContent === "Write to our staff")!.click());
    await settle();
    expect([document.querySelector<HTMLTextAreaElement>("#sato-chat-message")!.value, document.querySelector<HTMLInputElement>("#sato-chat-name")!.value]).toEqual(["I would like 20 litres of bilberries, Thursday 5 August. The day is full. Could you still help?", "Aino Laine"]);
    // Staff see how it began, not each press.
    await press("Send");
    expect(sent.find(({ url }) => url.endsWith("/conversations"))!.body.trail).toEqual([{ question: "20 litres of bilberries for Thursday, I collect", topic: "order" }]);
  });

  it.each([["higher", 9000, "€90"], ["lower", 9900, "€99"]])("asks again when the price was %s before the button was pressed", async (_, before, was) => {
    let now = before;
    const priced = (turn: OrderTurn): OrderTurn => ({ ...turn, berry: { ...berry, size: { ...berry.size, priceCents: now } } });
    steps = ({ draft = FULL }) => ({ ...NOTHING, order: priced(turnFor(draft)) });
    await open();
    await toSummary();
    orders = () => refused("PACKAGE_CHANGED", 409);
    now = 9400;
    await press(SEND);
    expect(document.activeElement?.textContent).toBe(`The berries now cost €94The price was ${was} when you opened this page. No reservation has been made yet, and your details are kept. If the new price suits you, send again.`);
    expect(document.querySelector("dl")!.textContent).toContain("Aino Laine");
    expect(lastPart()).toBe("Price €94Send again");
    // Said once, in the summary.
    expect(log().split("No reservation has been made yet")).toHaveLength(2);
    // A question in the middle does not hide it.
    await say("How do I pay?");
    expect(log()).toContain("The berries now cost €94");
    orders = () => Response.json({ data: receipt }, { status: 201 });
    await press("Send again");
    const [first, second] = sentOrders();
    expect([first.shownSubtotalCents, second]).toEqual([before, { ...first, shownSubtotalCents: 9400 }]);
    expect(log()).toContain("Your request has been sent");
  });

  it.each(["PACKAGE_CHANGED", "INVALID_QUANTITY"])("asks how much when the shop no longer has these litres (%s), and keeps the name and the key", async (code) => {
    await open();
    await toSummary();
    orders = () => refused(code, 409);
    const eight = { packageId: "mu-10", packageMl: 8_000, quantity: 1, priceCents: 4000 };
    steps = ({ draft = {} }) => draft.volumeMl === 8_000 ? { ...NOTHING, order: { ...turnFor(draft), berry: { ...berry, size: eight } } }
      : { ...NOTHING, order: { ...turnFor({ ...draft, volumeMl: undefined }), berry: { name: "Bilberry" }, step: "amount", amounts: [{ volumeMl: 8_000, priceCents: 4000 }], notes: [{ kind: "sizes", volumesMl: [5_000, 8_000] }] } as OrderTurn };
    await press(SEND);
    // The shop's sizes could not be read, but nothing was sent.
    expect(log()).toContain("No reservation has been made yet, and your details are kept.");
    expect(log()).toContain("We sell these sizes: 5 and 8 litres.");
    expect(document.activeElement?.textContent).toContain("How much?");
    await press("8 l, €40");
    expect(log()).toContain("Aino Laine");
    expect(log()).not.toContain("now cost");
    await press(SEND);
    const [first, second] = sentOrders();
    expect(second).toEqual({ ...first, quantity: 1, shownSubtotalCents: 4000, shownVolumeMl: 8_000 });
  });

  it.each([
    ["one of a size", 10_000, 1, 4700, "The size is now 9 lIt was 10 l when you opened this page. The price is the same, €47. No reservation has been made yet, and your details are kept."],
    ["several buckets", 20_000, 2, 9400, "The size is now 9 l and the price is €47You chose 2 × 10 l for €94. Only one of this size can be reserved. No reservation has been made yet, and your details are kept."],
  ])("says that the size changed and nothing was sent, for %s, before it asks how much (#1402)", async (_, volumeMl, quantity, priceCents, said) => {
    const before = { ...berry, size: { ...berry.size, quantity, priceCents } };
    steps = () => ({ ...NOTHING, order: { ...turnFor({ ...FULL, volumeMl }), berry: before } });
    await open();
    await toSummary();
    orders = () => refused("PACKAGE_CHANGED", 409);
    catalog = () => Response.json({ data: { products: [{ id: "mu", packages: [{ id: "mu-5", volumeMl: 5_000, priceCents: 2500 }, { id: "mu-10", volumeMl: 9_000, priceCents: 4700 }], dates: [] }] } });
    steps = ({ draft = {} }) => ({ ...NOTHING, order: draft.volumeMl === 9_000 ? { ...turnFor(draft), berry: { ...berry, size: { packageId: "mu-10", packageMl: 9_000, quantity: 1, priceCents: 4700 } } }
      : { ...turnFor({ ...draft, volumeMl: undefined }), berry: { name: "Bilberry" }, step: "amount", amounts: [{ volumeMl: 9_000, priceCents: 4700 }], notes: [{ kind: "sizes", volumesMl: [5_000, 9_000] }] } as OrderTurn });
    await press(SEND);
    expect(log().replaceAll("\u00a0", " ")).toContain(said);
    expect(heading()).toContain("How much?");
    await press("9 l, €47");
    await press(SEND);
    const [first, second] = sentOrders();
    expect([second.idempotencyKey, second.shownVolumeMl, second.customerName]).toEqual([first.idempotencyKey, 9_000, "Aino Laine"]);
  });

  it("treats a failure inside the shop as a lost answer: it may have come after the reservation was saved", async () => {
    await open();
    await toSummary();
    orders = () => refused("INTERNAL_ERROR", 500);
    await press(SEND);
    await press("Stop reserving");
    expect(log()).toContain("We may already have your reservation");
    expect(log()).not.toContain("Nothing was saved");
    await toSummary();
    await press(SEND);
    expect(new Set(sentOrders().map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1);
  });

  it.each(["CAPACITY_CHANGED", "PACKAGE_CHANGED"])("says that nothing was sent when the last litres of the shop are gone (%s)", async (code) => {
    await open();
    await toSummary();
    orders = () => refused(code, 409);
    steps = () => ({ ...NOTHING, blocks: [{ kind: "text", text: "There are no free days right now." }] });
    await press(SEND);
    expect(document.activeElement?.textContent).toContain("Your reservation was not sent.");
    expect(document.activeElement?.textContent).toContain("There are no free days right now.");
  });

  it("does not lead to the page, which has another key, after a lost answer", async () => {
    await open();
    await toSummary();
    orders = () => { throw new TypeError("offline"); };
    steps = ({ draft = {} }) => ({ ...NOTHING, order: { ...turnFor(draft), more: true } as OrderTurn });
    await press("Change: Day");
    expect(named("Open the reservation page")).toBeDefined();
    await press("Sat 7 Aug");
    await press(SEND);
    await press("Change: Day");
    expect(named("Open the reservation page")).toBeUndefined();
  });

  it("keeps the focus in the chat when what was used is gone", async () => {
    await open();
    await act(async () => questionField()!.focus());
    await say("20 litres of bilberries for Thursday, I collect");
    expect(document.activeElement?.textContent).toBe("Who is it for?");
    await act(async () => named("Stop reserving")!.focus());
    await press("Stop reserving");
    expect(document.activeElement?.textContent).toContain("Nothing was saved.");
  });

  it("sends and confirms in the language the reservation was made in, also after the page changes language", async () => {
    await open();
    await toSummary();
    await act(async () => root.render(<ChatVisitor preview={false}><ChatPlace on locale="fi" phone="+358401234567" email=""><ChatButton place="bar" /><ChatHost /></ChatPlace></ChatVisitor>));
    await settle();
    await press(SEND);
    expect(sentOrders()[0].locale).toBe("en");
    expect(log()).toContain("Your request has been sent");
  });

  it("still says the new price after another day had to be chosen", async () => {
    await open();
    await toSummary();
    orders = () => refused("PACKAGE_CHANGED", 409);
    const dearer = { ...berry, size: { ...berry.size, priceCents: 9900 } };
    steps = ({ draft = {} }) => ({ ...NOTHING, order: { ...turnFor(draft.date === SATURDAY ? draft : { ...draft, date: undefined }), berry: dearer } });
    await press(SEND);
    expect(heading()).toBe("For which day?");
    await press("Sat 7 Aug");
    expect(log()).toContain("The berries now cost €99");
  });

  it("asks for the address when a delivery is chosen later, and Back undoes a change of the name", async () => {
    await open();
    await toSummary();
    await press("Change: Name and number");
    await fill("#sato-order-customerName", "Someone Else");
    await press("Back");
    expect(log()).toContain("Aino Laine");
    await press("Change: How");
    await press("Bring them home");
    expect(heading()).toBe("Who is it for?");
    await press("Continue");
    expect(document.activeElement?.id).toBe("sato-order-streetAddress");
    await fill("#sato-order-streetAddress", "Test Street 1");
    await press("Continue");
    expect(log()).toContain("We agree the time and the delivery fee with you before the delivery.");
    expect(lastPart()).toBe(`Price €94, without delivery${SEND}`);
    await press(SEND);
    expect(sentOrders()[0]).toMatchObject({ fulfillmentMethod: "DELIVERY", streetAddress: "Test Street 1", city: "Pori" });
  });

  it("answers a question in the middle, keeps the open step under it, and stops when asked", async () => {
    await open();
    await toSummary();
    steps = ({ draft = {} }) => ({ ...NOTHING, topic: "pay", blocks: [{ kind: "text", text: "You pay nothing in advance." }], order: { ...turnFor(draft), notes: [{ kind: "continue" }] } });
    await say("How do I pay?");
    expect(sent.at(-1)!.body).toEqual({ locale: "en", question: "How do I pay?", draft: FULL });
    expect(log()).toContain("Let us continue the reservation.");
    expect(document.querySelectorAll("dl")).toHaveLength(1);
    await press("Stop reserving");
    expect(log()).toContain("Nothing was saved.");
    expect(document.querySelector("dl")).toBeNull();
  });

  it.each([["TOO_MANY_REQUESTS", 429, "Too many came from your connection", true], ["CHAT_OFF", 409, "You can't reserve in the chat right now", false], ["SHOP_PAUSED", 409, "Online reservations are paused", false]] as const)("keeps the details when the shop answers %s", async (code, status, text, again) => {
    await open();
    await toSummary();
    orders = () => refused(code, status);
    await press(SEND);
    expect(log()).toContain(text);
    expect(log()).toContain("Aino Laine");
    expect(!!named(SEND)).toBe(again);
    if (code !== "SHOP_PAUSED") expect(named("Open the reservation page")!.getAttribute("href")).toBe("/en/reserve?product=mu&package=mu-10");
  });

  it("goes back to the field that the shop refused", async () => {
    await open();
    await toSummary();
    orders = () => refused("VALIDATION_ERROR", 422, { mobile: "INVALID" });
    await press(SEND);
    expect(document.activeElement?.id).toBe("sato-order-mobile");
  });

  it("sends nothing from a preview of a look", async () => {
    await open({ preview: true });
    await toSummary();
    await press(SEND);
    expect(sentOrders()).toEqual([]);
    expect(log()).toContain("This is a preview. No reservation is sent.");
  });
});

describe("the words", () => {
  it("follow each language", () => {
    expect(sizesText({ volumesMl: [2_000, 5_000, 10_000], severalMl: 10_000 }, "fi")).toBe("Myymme näitä kokoja: 2, 5 ja 10 litraa. 10 litran ämpäreitä voit ottaa monta.");
    expect(sizesText({ volumesMl: [2_000, 5_000, 10_000], severalMl: 10_000 }, "en")).toBe("We sell these sizes: 2, 5 and 10 litres. You can take many 10-litre buckets.");
    const day = { date: THURSDAY, remainingMl: 8_000, again: false };
    expect([dayText({ ...day, reason: "full" }, "fi"), dayText({ ...day, reason: "few" }, "fi"), dayText({ ...day, reason: "full", again: true }, "fi")]).toEqual(["Torstaina 5.8. ei ole vapaata.", "Torstaina 5.8. on vain 8 litraa.", "Torstai 5.8. on edelleen täynnä."]);
    expect(askStaffText({ name: "Mustikka", volumeMl: 10_000, date: THURSDAY, full: true }, "fi")).toBe("Haluaisin 10 litraa mustikkaa, torstaina 5.8. Päivä on täynnä. Löytyisikö silti jotain?");
    expect(askStaffText({ name: "Kantarelli", volumeMl: 10_000 }, "fi")).toBe("Kantarelli, 10 litraa. Löytyisikö silti jotain?");
  });
});

it("names a lost day as the reservation page does (#1402)", () => {
  const titles = (locale: "fi" | "en") => (["full", "closed"] as const).map((why) => renderToStaticMarkup(<OrderWords turn={turnFor({ ...FULL, date: undefined })} locale={locale} lost={{ why, date: THURSDAY }} canWrite={false} open />).match(/<strong>(.*?)<\/strong>/)![1]);
  expect(titles("fi")).toEqual(["Päivä to 5.8. ehti täyttyä", "Päivää to 5.8. ei voi enää varata"]);
  expect(titles("en")).toEqual(["Thu 5 Aug just filled up", "Thu 5 Aug can no longer be reserved"]);
});
