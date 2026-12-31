// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderForm } from "@/app/[locale]/_looks/classic/order-form";
import type { PublicProduct } from "@/app/[locale]/_shop/catalog";
import type { Locale } from "@/lib/format";

const berry: PublicProduct = {
  id: "berry", name: "Mustikka", description: "", media: [],
  packages: [{ id: "five", label: "5 L", volumeMl: 5000, priceCents: 4000, isDefault: true }],
  dates: ["2099-08-10", "2099-08-11"].map((date) => ({ date, remainingMl: 25000, acceptsOrders: true, soldOut: false })),
};
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const field = (name: string) => container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
/** Fills in the form and sends it, and returns every element the page then scrolled to. */
async function sendOrder(locale: Locale, respond: () => Promise<Response>, contact = { phone: "0401234567", email: "" }) {
  vi.spyOn(globalThis, "fetch").mockImplementation(respond);
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  await act(async () => root.render(createElement(OrderForm, {
    locale, products: [berry], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456",
    contact: { ...contact, hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: [], today: "2099-08-01",
  })));
  field("customerName").value = "Aino Asiakas";
  field("mobile").value = "0401234567";
  field("notes").value = "Soita ensin";
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return scroll.mock.contexts;
}
/** Sends the filled form and returns the message once it has been scrolled to and focused. */
async function refusedOrder(locale: Locale, respond: () => Promise<Response>, contact?: { phone: string; email: string }) {
  const scrolledTo = await sendOrder(locale, respond, contact);
  const alert = container.querySelector(".form-error")!;
  expect(document.activeElement).toBe(alert);
  expect(scrolledTo).toEqual([alert]);
  expect([field("customerName").value, field("mobile").value, field("notes").value]).toEqual(["Aino Asiakas", "0401234567", "Soita ensin"]);
  return alert.textContent;
}
const refusal = (code: string) => async () => new Response(JSON.stringify({ code, message: "Internal text for staff" }), { status: 409 });

describe("a refused reservation (#729)", () => {
  it.each([
    ["CAPACITY_CHANGED", /ei ole enää riittävästi.*Valitse toinen päivä/, /no longer enough.*choose another date/],
    ["SOLD_OUT", /ei ole enää riittävästi.*Valitse toinen päivä/, /no longer enough.*choose another date/],
    ["SAME_DAY_CUTOFF", /Saman päivän.*Valitse toinen päivä/, /Same-day.*choose another date/],
    // Also the answer when staff pause the berry's season while the form is open.
    ["DATE_CLOSED", /ei voi enää varata.*Valitse toinen päivä tai marja/, /can no longer be reserved.*choose another date or berry/],
    ["IDEMPOTENCY_CONFLICT", /ehkä jo saaneet varauksesi.*Ota meihin yhteyttä/, /may already have your reservation.*contact us/],
    ["INTERNAL_ERROR", /^Varausta ei voitu lähettää\.$/, /^The reservation request could not be sent\.$/],
  ])("tells the customer what to do after %s, in both languages, and keeps their details", async (code, fi, en) => {
    expect(await refusedOrder("fi", refusal(code))).toMatch(fi);
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    root = createRoot(container);
    expect(await refusedOrder("en", refusal(code))).toMatch(en);
    // The customer can choose again and send.
    expect(container.querySelector("button[type=submit]")).not.toBeNull();
  });

  it("shows a lost connection too", async () => {
    expect(await refusedOrder("en", async () => { throw new TypeError("Failed to fetch"); })).toBe("The reservation request could not be sent.");
  });

  it("sends the same key again after a lost connection, so one reservation is never made twice", async () => {
    await refusedOrder("en", async () => { throw new TypeError("Failed to fetch"); });
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init!.body)).idempotencyKey)).toEqual(["key-1234567890123456", "key-1234567890123456"]);
  });

  it("sends the number with the shop's code, so a move of the shop cannot change it (#1172)", async () => {
    await refusedOrder("en", refusal("SOLD_OUT"));
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body))).toMatchObject({ mobile: "+358401234567" });
  });

  it("still goes to the field when the server names one", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ code: "VALIDATION_ERROR", fieldErrors: { mobile: "INVALID" } }), { status: 422 }));
    await act(async () => root.render(createElement(OrderForm, { locale: "en", products: [berry], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456", contact: { phone: "", email: "", hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: [], today: "2099-08-01" })));
    field("customerName").value = "Aino Asiakas";
    field("mobile").value = "0401234567";
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(document.activeElement).toBe(field("mobile"));
  });
});

describe("a form opened before the web shop was paused (#917)", () => {
  const phone = "+358401234567";
  const email = "shop@example.test";
  it.each([
    ["fi", { phone, email }, "Verkkovaraukset ovat tauolla", "Varaustasi ei lähetetty. Soita tai laita viesti, niin autamme. Kirjoittamasi tiedot ovat yhä tällä sivulla.", [["Soita +358 40 123 4567", `tel:${phone}`], ["Lähetä viesti", `sms:${phone}`]]],
    ["en", { phone, email }, "Online reservations are paused", "Your reservation was not sent. Call or send a message and we will help. What you typed is still on this page.", [["Call +358 40 123 4567", `tel:${phone}`], ["Send a message", `sms:${phone}`]]],
    ["fi", { phone: "", email }, "Verkkovaraukset ovat tauolla", "Varaustasi ei lähetetty. Lähetä sähköpostia, niin autamme. Kirjoittamasi tiedot ovat yhä tällä sivulla.", [["Lähetä sähköpostia", `mailto:${email}`]]],
    ["en", { phone: "", email }, "Online reservations are paused", "Your reservation was not sent. Send us an email and we will help. What you typed is still on this page.", [["Send an email", `mailto:${email}`]]],
    ["en", { phone: "", email: "" }, "Online reservations are paused", "Your reservation was not sent. What you typed is still on this page.", []],
  ] as const)("says why in %s with %o, and the first way to reach the shop takes the place of Send", async (locale, contact, title, body, buttons) => {
    await refusedOrder(locale, refusal("SHOP_PAUSED"), contact);
    const links = (selector: string) => [...container.querySelectorAll(`${selector} a`)].map((link) => [link.textContent, link.getAttribute("href")]);
    expect(container.querySelector(".form-error strong")!.textContent).toBe(title);
    expect(container.querySelector(".form-error span")!.textContent).toBe(body);
    expect(links(".form-error")).toEqual(buttons);
    expect(links(".reservation-summary-bar")).toEqual(buttons.slice(0, 1));
    expect(container.querySelector("button[type=submit]")).toBeNull();
  });
});

describe("a sent reservation (#918)", () => {
  it.each([["fi", "Varauspyyntö vastaanotettu"], ["en", "Reservation request received"]] as const)("moves to the confirmation heading in %s", async (locale, title) => {
    const receipt = { publicReference: "R-TEST01", productName: "Mustikka", packageLabel: "5 L", volumeMl: 5000, fulfillmentDate: "2099-08-10", pickup: { name: "Tori", address: "Pori", instructions: "", time: "20:00" } };
    const scrolledTo = await sendOrder(locale, async () => new Response(JSON.stringify({ data: receipt }), { status: 201 }));
    const heading = container.querySelector("h2")!;
    expect(heading.textContent).toBe(title);
    expect(document.activeElement).toBe(heading);
    expect(scrolledTo).toEqual([heading]);
    expect(container.textContent).toContain("R-TEST01");
    expect(container.querySelector("#own-page")).toBeNull();
  });

  it("leads to the reservation's own page (#1220)", async () => {
    const receipt = { publicReference: "R-TEST01", productName: "Mustikka", packageLabel: "5 L", volumeMl: 5000, fulfillmentDate: "2099-08-10", linkPath: "/en/order/0123456789abcdef0123456789abcdef" };
    await sendOrder("en", async () => new Response(JSON.stringify({ data: receipt }), { status: 201 }));
    expect(container.querySelector("[aria-labelledby=own-page] a")!.getAttribute("href")).toBe(receipt.linkPath);
  });
});
