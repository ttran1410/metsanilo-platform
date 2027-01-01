// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnPage } from "@/app/[locale]/_shop/own-page";
import { OrderPage } from "@/app/[locale]/_shop/order-page";
import { sato } from "@/app/[locale]/_looks/sato";
import type { OrderLinkPage } from "@/domain/order-links";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...await original<object>(), useRouter: () => router }));

/** The link after sending a reservation, and the page that stays up to date (#1220). */
const PATH = "/fi/order/0123456789abcdef0123456789abcdef";
let root: Root;
let copied: string[];
let shared: ShareData[];
let share: ((data: ShareData) => Promise<void>) | undefined;
const phone = (matches: boolean) => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: matches && query === "(pointer: coarse)", media: query }) as MediaQueryList);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  [copied, shared] = [[], []];
  share = async (data) => { shared.push(data); };
  router.refresh.mockClear();
  Object.defineProperty(navigator, "share", { configurable: true, get: () => share });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<OwnPage locale="fi" path={PATH} styles={{ main: "", button: "", second: "", status: "" }} />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const send = () => act(async () => document.querySelector("button")!.click());
const status = () => document.querySelector("[role=status]")!.textContent;

it("opens the page, and shows the address nowhere", () => {
  expect(document.querySelector("a")!.getAttribute("href")).toBe(PATH);
  expect(document.body.textContent).not.toContain("0123456789abcdef");
});

it("opens the share menu of a phone", async () => {
  phone(true);
  await send();
  expect(shared).toEqual([{ title: "Varauksesi | METSÄNILO", url: `${window.location.origin}${PATH}` }]);
  expect([copied, status()]).toEqual([[], ""]);
});

it("copies the link on a computer, also when it has a share menu", async () => {
  phone(false);
  await send();
  expect([shared, copied]).toEqual([[], [`${window.location.origin}${PATH}`]]);
  expect(status()).toBe("Linkki on kopioitu. Liitä se viestiin tai muistiinpanoihin.");
});

it("does nothing when somebody closes the share menu, and copies when it does not open", async () => {
  phone(true);
  share = async () => { throw new DOMException("closed", "AbortError"); };
  await send();
  expect([copied, status()]).toEqual([[], ""]);
  share = async () => { throw new DOMException("no", "NotAllowedError"); };
  await send();
  expect(copied).toHaveLength(1);
});

it("says so when the link cannot be copied", async () => {
  phone(false);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  await send();
  expect(status()).toBe("Linkkiä ei voitu kopioida. Avaa sivu ja tallenna sen osoite.");
});

const shop = { contactPhone: "+358405550123", contactEmail: "", logoUrl: null, storefrontLook: "sato", storefrontTheme: "forest-harvest", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: false, chatEnabled: false };
type Open = Extract<OrderLinkPage, { state: "OPEN" }>;
const coming: NonNullable<Open["coming"]> = { pickup: { name: { fi: "Tori", en: "Market" }, address: "", instructions: { fi: "", en: "" }, time: "20:00" }, itemsCents: 4700, deliveryFeeCents: 0, totalCents: 4700, payment: { state: "PART", leftCents: 2700 }, cancel: "CAN_ASK", steps: [{ stage: "RECEIVED", done: true, at: null }] };
const showOrder = (values: Partial<Open>, linkToken?: string, { canReserve = true, seasonOver = false } = {}) => act(async () => root.render(<OrderPage locale="fi" shop={shop} today="2027-08-10" country="FI" linkToken={linkToken} paymentMethods={["CASH"]} canReserve={canReserve} seasonOver={seasonOver} parts={sato.order.parts} order={{
  state: "OPEN", stage: "CONFIRMED", review: "NOT_YET", firstName: "Päivi", shortName: "Päivi M.", publicReference: "R-EE57FDC16A", productName: { fi: "Mustikka", en: "Blueberry" }, quantity: 1, volumeMl: 10000, fulfillmentDate: "2027-08-12", fulfillmentMethod: "PICKUP", handedOverOn: null,
  coming, ...values,
}} />));
const comeBack = (visibilityState = "visible") => { vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibilityState as DocumentVisibilityState); document.dispatchEvent(new Event("visibilitychange")); };

it("loads the order again when somebody comes back to the page, until the berries are handed over", async () => {
  await showOrder({});
  expect(document.body.textContent).toContain("Maksamatta 27\u00a0€");
  comeBack("hidden");
  expect(router.refresh).not.toHaveBeenCalled();
  comeBack();
  expect(router.refresh).toHaveBeenCalledTimes(1);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  comeBack();
  expect(router.refresh).toHaveBeenCalledTimes(1);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await showOrder({ stage: "HANDED_OVER", review: "HIDDEN", coming: null });
  comeBack();
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("leads to reserving again only while that is possible (#1402)", async () => {
  const shown = async (stage: "CANCELLED" | "NOT_PICKED_UP", when?: { canReserve: boolean; seasonOver?: boolean }) => {
    await showOrder({ stage, coming: null }, undefined, when);
    return [document.querySelector("h1")!.textContent, document.querySelector("h1 + p")?.textContent, !!document.querySelector('a[href="/fi/reserve"]')];
  };
  const over = { canReserve: false, seasonOver: true };
  expect([await shown("CANCELLED"), await shown("CANCELLED", { canReserve: false }), await shown("CANCELLED", over)]).toEqual([
    ["Varauksesi on peruttu", "Voit varata uudelleen milloin vain.", true], ["Varauksesi on peruttu", undefined, false], ["Varauksesi on peruttu", undefined, false],
  ]);
  // During a pause staff can still help by phone.
  const call = "Soita tai lähetä viesti, jos haluat vielä marjoja.";
  expect([await shown("NOT_PICKED_UP"), await shown("NOT_PICKED_UP", { canReserve: false }), await shown("NOT_PICKED_UP", over)]).toEqual([
    ["Varausta ei noudettu", call, true], ["Varausta ei noudettu", call, false], ["Varausta ei noudettu", undefined, false],
  ]);
});

describe("asking to cancel (#1221)", () => {
  const SECRET = "0123456789abcdef0123456789abcdef";
  const button = (name: string) => [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name);
  const press = (name: string) => act(async () => button(name)!.click());
  const answer = (response: () => Promise<Response>) => vi.spyOn(globalThis, "fetch").mockImplementation(response);

  it("asks once more before it sends, and No sends nothing", async () => {
    const sent = answer(async () => new Response("{}"));
    await showOrder({}, SECRET);
    await press("En pääse tulemaan");
    expect(document.activeElement!.textContent).toBe("Haluatko perua varauksen?");
    await press("En, pidän varauksen");
    expect(document.activeElement).toBe(button("En pääse tulemaan"));
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends the request once, and then shows what the order says", async () => {
    const sent = answer(async () => new Response("{}"));
    await showOrder({}, SECRET);
    await press("En pääse tulemaan");
    await press("Kyllä, pyydä perumista");
    expect(sent.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([["/api/public/orders/cancel-request", "POST", JSON.stringify({ linkToken: SECRET })]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await showOrder({ coming: { ...coming, cancel: "ASKED" } });
    expect(document.activeElement!.textContent).toContain("Pyysit varauksen perumista");
    expect(button("En pääse tulemaan")).toBeUndefined();
  });

  it("reads the page again when it was too late", async () => {
    answer(async () => new Response("{}", { status: 409 }));
    await showOrder({}, SECRET);
    await press("En pääse tulemaan");
    await press("Kyllä, pyydä perumista");
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("Pyyntöä ei lähetetty");
  });

  it.each([["the shop does not answer", async () => { throw new TypeError("offline"); }], ["there were too many requests", async () => new Response("{}", { status: 429 })]])("says so when %s, and can be sent again", async (_, response) => {
    answer(response);
    await showOrder({}, SECRET);
    await press("En pääse tulemaan");
    await press("Kyllä, pyydä perumista");
    expect(document.querySelector("[role=alert]")!.textContent).toBe("Pyyntöä ei lähetetty. Yritä uudelleen.");
    expect(router.refresh).not.toHaveBeenCalled();
    expect(button("Kyllä, pyydä perumista")!.getAttribute("aria-disabled")).toBeNull();
  });
});
