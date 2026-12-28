// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/manual-orders",
}));

import { ManualOrdersWorkspace } from "@/app/admin/manual-orders/manual-orders-workspace";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

const catalog = [{ product: { id: "p1", nameFi: "Mustikka", nameEn: "Blueberry" }, packages: [{ id: "k1", labelFi: "10 l", volumeMl: 10_000, priceCents: 4500 }] }];

let container: HTMLDivElement;
let root: Root;
let productsResponse: () => Response;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  invalidateAdminQuery("admin-products-options");
  productsResponse = () => new Response(JSON.stringify({ data: catalog }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).startsWith("/api/admin/products")
    ? productsResponse()
    : new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const render = (props: Partial<Parameters<typeof ManualOrdersWorkspace>[0]> & { key?: string } = {}) =>
  act(async () => root.render(createElement(ManualOrdersWorkspace, { products: [], loadInitialFromApi: true, ...props })));
const text = () => container.textContent ?? "";
const submitButtons = () => [...container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
const productOptions = () => container.querySelectorAll('select[name="productId"] option').length;

describe("manual order product load (#589)", () => {
  it("blocks order entry while products load, then allows it once they arrive", async () => {
    let resolve: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation((input) => String(input).startsWith("/api/admin/products")
      ? new Promise<Response>((done) => { resolve = done; })
      : Promise.resolve(new Response(JSON.stringify({ data: [] }))));
    await render();
    expect(submitButtons()).toHaveLength(2);
    expect(submitButtons().every((button) => button.disabled)).toBe(true);
    expect(text()).toContain("Loading products");

    await act(async () => resolve(new Response(JSON.stringify({ data: catalog }))));
    expect(productOptions()).toBe(1);
    expect(container.querySelector("select[name='productId'] option")!.textContent).toBe("Blueberry (Mustikka)");
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
    expect(text()).not.toContain("Loading products");
  });

  it("shows an error with Retry and disables submit when products fail, and enables submit after a successful retry", async () => {
    productsResponse = () => new Response(JSON.stringify({ code: "INTERNAL", message: "Unable to load products" }), { status: 500 });
    await render();
    expect(text()).toContain("Unable to load products");
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
    expect(retry).toBeDefined();
    expect(submitButtons().every((button) => button.disabled)).toBe(true);

    productsResponse = () => new Response(JSON.stringify({ data: catalog }));
    await act(async () => retry!.click());
    expect(text()).not.toContain("Unable to load products");
    expect(productOptions()).toBe(1);
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
  });

  it("shows a distinct no-products notice and disables submit when the catalog is empty", async () => {
    productsResponse = () => new Response(JSON.stringify({ data: [] }));
    await render();
    expect(text()).toContain("No products are available. Add a product before creating an order.");
    expect(text()).not.toContain("Unable to load products");
    expect(submitButtons().every((button) => button.disabled)).toBe(true);
    expect(container.querySelector('a[href="/admin/products"]')).toBeNull();

    await render({ key: "reader", canReadProducts: true });
    expect(container.querySelector('a[href="/admin/products"]')).not.toBeNull();
  });

  it("uses products passed from the server without loading them", async () => {
    await render({ products: catalog, loadInitialFromApi: false });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/admin/products"))).toBe(false);
    expect(productOptions()).toBe(1);
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
  });
});

describe("override closed day (#712)", () => {
  const box = () => [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.closest("label")?.textContent?.includes("Override closed day"));
  it("is offered only with the permission, starts off, and never applies to a historical record", async () => {
    await render();
    expect(box()).toBeUndefined();
    await render({ canOverrideClosedDay: true, key: "allowed" });
    expect(box()?.checked).toBe(false);
    await act(async () => box()!.click());
    expect(box()?.checked).toBe(true);
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Historical Record"))!.click());
    expect(box()).toBeUndefined();
    // The page remounts the form for the next order, so the choice is not remembered.
    await render({ canOverrideClosedDay: true, key: "next-order" });
    expect(box()?.checked).toBe(false);
  });
});

describe("the chosen day before saving (#825)", () => {
  const onSale = { season: { nameFi: "Kesä", nameEn: "Summer" }, status: "ACTIVE", remainingMl: 12_500, refusal: null, overrideRefusal: null };
  const closed = { ...onSale, refusal: { code: "DATE_CLOSED", message: "Date is closed" } };
  let checks: Array<{ query: Record<string, string>; answer: (data: unknown, status?: number) => Promise<void> }>;
  const region = () => container.querySelector('input[name="fulfillmentDate"]')!.closest(".card")!.querySelector("[role=status]");
  const pick = async (name: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  };
  beforeEach(() => {
    vi.useFakeTimers();
    checks = [];
    vi.mocked(fetch).mockImplementation((input) => {
      const url = new URL(String(input), "http://localhost");
      if (!url.pathname.endsWith("/external/check")) return Promise.resolve(new Response(JSON.stringify({ data: [] })));
      return new Promise<Response>((done) => checks.push({ query: Object.fromEntries(url.searchParams), answer: (data, status = 200) => act(async () => done(new Response(JSON.stringify({ data }), { status }))) }));
    });
  });
  afterEach(() => vi.useRealTimers());
  const open = (props = {}) => render({ products: catalog, loadInitialFromApi: false, ...props });

  it("shows the season, its state and the litres left, and never an older answer", async () => {
    await open();
    expect(checks).toHaveLength(0);
    await pick("fulfillmentDate", "2099-07-01");
    expect(checks[0].query).toEqual({ productId: "p1", packageId: "k1", quantity: "1", fulfillmentDate: "2099-07-01" });
    await pick("quantity", "2");
    await checks[1].answer(onSale);
    await checks[0].answer({ ...onSale, remainingMl: 99_000 });
    expect(region()!.textContent).toBe("Summer (Kesä) · Active · 12.5 L left");
  });

  it("says why the order would be refused, and offers the override only to staff who may use it", async () => {
    await open();
    await pick("fulfillmentDate", "2099-07-01");
    await checks[0].answer(closed);
    expect(region()!.textContent).toContain("This order would be refused: Date is closed");
    expect(region()!.textContent).not.toContain("Override closed day");
  });

  it("calls an order with the override an exception, unless that is refused too", async () => {
    await open({ canOverrideClosedDay: true });
    await pick("fulfillmentDate", "2099-07-01");
    await checks[0].answer(closed);
    expect(region()!.textContent).toContain("You can still take it with Override closed day.");
    await act(async () => container.querySelector<HTMLInputElement>('input[aria-describedby="override-closed-day-help"]')!.click());
    expect(region()!.textContent).toContain("This order is an exception: Date is closed");
    await pick("fulfillmentDate", "2099-07-02");
    await checks[1].answer({ ...closed, overrideRefusal: { code: "SOLD_OUT", message: "Product is sold out" } });
    expect(region()!.textContent).toContain("This order would be refused: Product is sold out");
  });

  it("lets staff save when the check fails, and says nothing about sale for a historical record", async () => {
    await open();
    await pick("fulfillmentDate", "2099-07-01");
    await checks[0].answer(null, 500);
    expect(region()!.textContent).toContain("You can still save the order");
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Historical Record"))!.click());
    expect(region()).toBeNull();
  });
});

const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === label || (label.length > 8 && item.textContent?.includes(label)))!;
const click = (label: string) => act(async () => button(label).click());
const field = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
async function type(name: string, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
  await act(async () => { field(name).dispatchEvent(new Event("input", { bubbles: true })); });
}
const fieldError = (name: string) => (field(name).closest("label") ?? field(name).parentElement)!.querySelector(".field-error-message")?.textContent ?? null;
const save = () => act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const sent = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => ({ url: String(url), body: JSON.parse(init!.body as string) as Record<string, unknown> }));
let run = 0;
/** A 10 L pickup at 45.00 €, ready to save. */
async function open(canRecordPayment = true) {
  vi.mocked(fetch).mockClear();
  await render({ key: `historical-${++run}`, products: catalog, loadInitialFromApi: false, canRecordPayment });
  await click("Historical Record");
  await type("fulfillmentDate", "2026-07-01");
  await type("handoverTime", "14:30");
  await type("customerName", "Aino Korhonen");
  await type("mobile", "+358401234567");
  await type("reason", "Paper record");
}

describe("money on a historical record (#717, #754, #815)", () => {
  it("records the total only while the amount is untouched, and exactly what was typed otherwise", async () => {
    for (const [typed, cents] of [[null, 4500], ["12.5", 1250], ["12,50", 1250], ["0,01", 1], ["45", 4500], ["19.99", 1999]] as const) {
      await open();
      if (typed !== null) await type("paymentEuros", typed);
      await save();
      expect(sent(), String(typed)).toEqual([{ url: "/api/admin/orders/historical", body: expect.objectContaining({ paymentAmountCents: cents, paymentMethod: "CASH" }) }]);
    }
  });

  it("shows a field error and sends nothing for an amount that is not above zero or is above the total", async () => {
    for (const typed of ["0", "0,00", "", "-5", "abc", "1,234", "45.01"]) {
      await open();
      await type("paymentEuros", typed);
      await save();
      expect(sent(), typed).toEqual([]);
      expect(fieldError("paymentEuros"), typed).toMatch(typed === "45.01" ? /more than the total of 45.00/ : /above 0/);
      expect(field("paymentEuros").getAttribute("aria-invalid")).toBe("true");
      expect(field("paymentEuros").value).toBe(typed);
    }
    await type("paymentEuros", "20");
    expect(fieldError("paymentEuros")).toBeNull();
    await type("quantity", "2");
    await save();
    expect(sent()[0].body).toMatchObject({ quantity: 2, paymentAmountCents: 2000 });
  });

  it("sends no payment for Unpaid, whatever was typed before", async () => {
    await open();
    await type("paymentEuros", "0");
    await click("Unpaid");
    await save();
    expect(sent()[0].body).not.toHaveProperty("paymentAmountCents");
  });

  it("asks for the fee of a historical delivery on its field, takes 0, and keeps it optional for a new order", async () => {
    await open();
    await click("Delivered (Delivery)");
    await type("streetAddress", "Test street 1");
    await save();
    expect(sent()).toEqual([]);
    expect(fieldError("deliveryFeeEuros")).toMatch(/0 for free delivery/);
    await click("New Order Intake");
    expect(fieldError("deliveryFeeEuros")).toBeNull();
    expect(text()).not.toContain("Nothing was saved");
    await click("Historical Record");
    await click("Delivered (Delivery)");
    await save();
    expect(fieldError("deliveryFeeEuros")).toMatch(/0 for free delivery/);
    await type("deliveryFeeEuros", "0");
    expect(fieldError("deliveryFeeEuros")).toBeNull();
    await save();
    expect(sent()[0].body).toMatchObject({ deliveryFeeCents: 0, paymentAmountCents: 4500 });

    await click("New Order Intake");
    await type("deliveryFeeEuros", "");
    await save();
    expect(sent()[1].url).toBe("/api/admin/orders/external");
    expect(sent()[1].body).not.toHaveProperty("deliveryFeeCents");
  });

  it("records an order without its payment for staff who may not record payments, and says why", async () => {
    await open(false);
    expect(button("Paid").disabled).toBe(true);
    expect(text()).toContain("Adding its payment needs the Record payments permission");
    await save();
    expect(sent()[0].body).not.toHaveProperty("paymentAmountCents");
  });

  it("puts the server's fee and payment refusals on their fields", async () => {
    await open();
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ code: "PAYMENT_EXCEEDS_TOTAL", message: "Payment exceeds order total", fieldErrors: { paymentAmountCents: "EXCEEDS_TOTAL" } }), { status: 409 }));
    await save();
    expect(fieldError("paymentEuros")).toMatch(/more than the order total/);
  });
});

describe("handover of a historical record (#765, #813)", () => {
  afterEach(() => vi.useRealTimers());

  it("asks for one date and sends it with the time as the handover in Helsinki time", async () => {
    for (const [fulfillmentDate, time, instant] of [["2026-07-01", "14:30", "2026-07-01T11:30:00.000Z"], ["2026-01-15", "14:30", "2026-01-15T12:30:00.000Z"], ["2026-07-02", "00:15", "2026-07-01T21:15:00.000Z"], ["2026-10-25", "12:00", "2026-10-25T10:00:00.000Z"], ["2026-03-29", "12:00", "2026-03-29T09:00:00.000Z"]] as const) {
      await open();
      await type("fulfillmentDate", fulfillmentDate);
      expect(container.querySelectorAll('input[type="date"]')).toHaveLength(1);
      await type("handoverTime", time);
      await save();
      expect(sent()[0].body).toMatchObject({ fulfillmentDate, completedAt: instant });
    }
  });

  it("fills in noon for a past day and the current time for today, until staff change it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-10T21:05:00Z") }); // 00:05 on 11 August in Helsinki
    await render({ key: "default-time", products: catalog, loadInitialFromApi: false });
    await click("Historical Record");
    expect(field("handoverTime").value).toBe("");
    await type("fulfillmentDate", "2026-08-10");
    expect(field("handoverTime").value).toBe("12:00");
    await type("fulfillmentDate", "2026-08-11");
    expect(field("handoverTime").value).toBe("00:05");
    await type("handoverTime", "00:01");
    await type("fulfillmentDate", "2026-08-10");
    expect(field("handoverTime").value).toBe("00:01");
  });

  it("asks for a missing handover time and refuses a future one on the field, and sends nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-10T21:30:00Z") }); // 00:30 on 11 August in Helsinki
    await open();
    await type("handoverTime", "");
    await save();
    expect(fieldError("handoverTime")).toMatch(/Enter the time/);
    expect(field("handoverTime").getAttribute("aria-invalid")).toBe("true");
    await type("fulfillmentDate", "2026-08-11");
    await type("handoverTime", "00:31");
    expect(fieldError("handoverTime")).toBeNull();
    await save();
    expect(fieldError("handoverTime")).toMatch(/future/);
    await type("fulfillmentDate", "2026-08-12");
    await save();
    expect(fieldError("fulfillmentDate")).toMatch(/today or an earlier day/);
    expect(sent()).toEqual([]);
    await type("fulfillmentDate", "2026-08-11");
    await type("handoverTime", "00:30");
    await save();
    expect(sent()).toHaveLength(1);
  });

  it("puts the server's date refusals on their fields, and asks for no handover on a new order", async () => {
    await open();
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ code: "VALIDATION_ERROR", message: "Refused", fieldErrors: { fulfillmentDate: "IN_FUTURE", completedAt: "IN_FUTURE" } }), { status: 422 }));
    await save();
    expect(fieldError("fulfillmentDate")).toMatch(/today or an earlier day/);
    expect(fieldError("handoverTime")).toMatch(/future/);
    await click("New Order Intake");
    expect(field("handoverTime")).toBeNull();
    expect(fieldError("fulfillmentDate")).toBeNull();
    await save();
    expect(sent()[1].body).not.toHaveProperty("completedAt");
  });
});

describe("retry of a historical record (#766)", () => {
  afterEach(() => vi.useRealTimers());

  it("sends the same default time again when the clock has moved on", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-10T10:00:00Z") });
    vi.mocked(fetch).mockClear();
    await render({ key: "default-time-retry", products: catalog, loadInitialFromApi: false });
    await click("Historical Record");
    for (const [name, value] of [["fulfillmentDate", "2026-08-10"], ["customerName", "Aino"], ["mobile", "+358401234567"], ["reason", "Paper record"]]) await type(name, value);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await save();
    vi.setSystemTime(new Date("2026-08-10T10:07:00Z"));
    await save();
    const [first, second] = sent().map((request) => request.body);
    expect(first.completedAt).toBe("2026-08-10T10:00:00.000Z");
    expect(second).toEqual(first);
  });

  it("says the outcome is unknown after a lost answer, and sends the same key and content again", async () => {
    await open();
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await save();
    expect(text()).toContain("may or may not be saved");
    vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }));
    await save();
    expect(text()).toContain("may or may not be saved");
    await save();
    const [first, second, third] = sent().map((request) => request.body);
    expect(first.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it("keeps the key when details change, and uses a new one on the next form", async () => {
    await open();
    await save();
    await type("customerName", "Eino Korhonen");
    await save();
    const [first, second] = sent().map((request) => request.body);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    await open();
    await save();
    expect(sent()[0].body.idempotencyKey).not.toBe(first.idempotencyKey);
  });
});
