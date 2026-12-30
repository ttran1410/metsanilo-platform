// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderForm, type PublicProduct } from "@/app/[locale]/order-form";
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
/** Sends the filled form and returns the message once it has been scrolled to and focused. */
async function refusedOrder(locale: Locale, respond: () => Promise<Response>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(respond);
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  await act(async () => root.render(createElement(OrderForm, {
    locale, products: [berry], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456",
    contact: { phone: "0401234567", email: "", hours: "" }, country: "FI", usualCity: "Pori", today: "2099-08-01",
  })));
  field("customerName").value = "Aino Asiakas";
  field("mobile").value = "0401234567";
  field("notes").value = "Soita ensin";
  await act(async () => {
    container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const alert = container.querySelector(".form-error")!;
  expect(document.activeElement).toBe(alert);
  expect(scroll.mock.contexts).toEqual([alert]);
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
  });

  it("shows a lost connection too", async () => {
    expect(await refusedOrder("en", async () => { throw new TypeError("Failed to fetch"); })).toBe("The reservation request could not be sent.");
  });

  it("sends the number with the shop's code, so a move of the shop cannot change it (#1172)", async () => {
    await refusedOrder("en", refusal("SOLD_OUT"));
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body))).toMatchObject({ mobile: "+358401234567" });
  });

  it("still goes to the field when the server names one", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ code: "VALIDATION_ERROR", fieldErrors: { mobile: "INVALID" } }), { status: 422 }));
    await act(async () => root.render(createElement(OrderForm, { locale: "en", products: [berry], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456", contact: { phone: "", email: "", hours: "" }, country: "FI", usualCity: "Pori", today: "2099-08-01" })));
    field("customerName").value = "Aino Asiakas";
    field("mobile").value = "0401234567";
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(document.activeElement).toBe(field("mobile"));
  });
});
