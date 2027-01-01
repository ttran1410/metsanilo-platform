// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OrderForm } from "@/app/[locale]/_looks/classic/order-form";
import type { PublicProduct } from "@/app/[locale]/_shop/catalog";
import type { Locale } from "@/lib/format";

/** 5 L fits on the first day. 10 L fits on no open day: the only day with enough litres takes no orders. */
const berry: PublicProduct = {
  id: "berry", name: "Mustikka", description: "", media: [],
  packages: [
    { id: "five", label: "5 L", volumeMl: 5000, priceCents: 4000, isDefault: false },
    { id: "ten", label: "10 L", volumeMl: 10000, priceCents: 7500, isDefault: true },
  ],
  dates: [
    { date: "2099-08-10", remainingMl: 6000, acceptsOrders: true, soldOut: false },
    { date: "2099-08-11", remainingMl: 6000, acceptsOrders: true, soldOut: false },
    { date: "2099-08-12", remainingMl: 25000, acceptsOrders: false, soldOut: false },
  ],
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
});

describe("a package that cannot be ordered (#1092)", () => {
  it.each<[Locale, string]>([
    ["fi", "Ei riittävästi litroja jäljellä"],
    ["en", "Not enough litres left"],
  ])("looks different and says why in %s", async (locale, reason) => {
    await act(async () => root.render(createElement(OrderForm, {
      locale, products: [berry], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456",
      contact: { phone: "", email: "", hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: [], today: "2099-08-01",
    })));
    const card = (id: string) => container.querySelector(`input[name="packageId"][value="${id}"]`)!.closest("label")!;

    expect(card("ten").querySelector("input")!.disabled).toBe(true);
    expect(card("ten").classList).toContain("unavailable");
    expect(card("ten").textContent).toContain(reason);

    expect(card("five").querySelector("input")!.disabled).toBe(false);
    expect(card("five").classList).not.toContain("unavailable");
    expect(card("five").classList).toContain("selected");
    expect(card("five").textContent).not.toContain(reason);
  });

  it("starts again from one when another package is chosen", async () => {
    await act(async () => root.render(createElement(OrderForm, {
      locale: "en", products: [{ ...berry, dates: [{ date: "2099-08-10", remainingMl: 50000, acceptsOrders: true, soldOut: false }] }], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456",
      contact: { phone: "", email: "", hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: [], today: "2099-08-01",
    })));
    const quantity = () => container.querySelector<HTMLInputElement>('input[name="quantity"]');
    const choose = (id: string) => act(async () => container.querySelector<HTMLInputElement>(`input[name="packageId"][value="${id}"]`)!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Increase quantity"]')!.click());
    expect(quantity()!.value).toBe("2");
    await choose("five");
    expect(quantity()).toBeNull();
    await choose("ten");
    expect(quantity()!.value).toBe("1");
  });
});

describe("the quantity (#747)", () => {
  const render = (locale: Locale) => act(async () => root.render(createElement(OrderForm, {
    locale, products: [{ ...berry, dates: [{ date: "2099-08-10", remainingMl: 50000, acceptsOrders: true, soldOut: false }] }], pickup: { name: "", address: "", instructions: "", time: "" }, idempotencyKey: "key-1234567890123456",
    contact: { phone: "", email: "", hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: [], today: "2099-08-01",
  })));
  const quantity = () => container.querySelector<HTMLInputElement>('input[name="quantity"]')!;

  it.each<[Locale, string, string, string]>([
    ["fi", "Määrä", "Vähennä määrää", "Lisää määrää"],
    ["en", "Quantity", "Decrease quantity", "Increase quantity"],
  ])("has names in %s, and pressing the label or the help changes nothing", async (locale, name, less, more) => {
    await render(locale);
    await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${more}"]`)!.click());
    expect([...quantity().labels!].map((label) => label.textContent)).toEqual([name]);
    expect(container.querySelector(`[aria-label="${less}"]`)!.closest("label")).toBeNull();
    const help = container.querySelector<HTMLElement>(`#${quantity().getAttribute("aria-describedby")}`)!;
    for (const words of [quantity().labels![0], help]) await act(async () => words.click());
    expect(quantity().value).toBe("2");
  });

  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(quantity(), value);
    quantity().dispatchEvent(new Event("input", { bubbles: true }));
  });

  it.each([["1.5", "1"], ["2.9", "2"], ["12", "12"], ["101", "100"]])("makes %s the whole number %s", async (typed, kept) => {
    await render("en");
    await type(typed);
    expect(quantity().value).toBe(kept);
  });

  it("writes no number into a field that is still being typed in, so 1.5 does not become 15", async () => {
    await render("en");
    await type("3");
    // What a browser says while the field is empty or holds "1.".
    await type("");
    expect(quantity().value).toBe("");
    expect(container.querySelector(".summary-selection small")!.textContent).toContain("3 items");
    await act(async () => quantity().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(quantity().value).toBe("3");
  });
});
