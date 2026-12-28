// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { OrderEditForm } from "@/app/admin/orders/[id]/edit/order-edit-view";
import { OrderEditQueryLoader } from "@/app/admin/orders/[id]/edit/query-loader";

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];
const order = {
  id: "order-1", publicReference: "ORD-1001", status: "CONFIRMED", version: 1, customerName: "Aino Korhonen", mobile: "+358401234567", email: null,
  fulfillmentDate: "2099-08-14", fulfillmentMethod: "DELIVERY", productId: "product-1", packageId: "package-1", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 L", packageLabelEn: "1 L",
  volumeMl: 1000, quantity: 1, itemSubtotalCents: 2000, deliveryFeeCents: null, finalTotalCents: null, streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki",
  orderSource: "WEBSITE", facebookProfile: null, pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null, createdAt: "2026-12-19T08:00:00.000Z", updatedAt: "2026-12-19T08:00:00.000Z",
};
const products = [{ product: { id: "product-1", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true }, packages: [{ id: "package-1", labelFi: "1 L", labelEn: "1 L", volumeMl: 1000, priceCents: 2500, active: true }] }];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: {} })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("item price controls follow orders.pricing (#603)", () => {
  it("keeps the item price read-only in Adjust Pricing / Fee without orders.pricing, while the pending fee stays editable", async () => {
    for (const canChangeItemPrice of [false, true]) {
      const capabilities = { canUpdate: true, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice };
      await act(async () => root.render(createElement(OrderDetailView, { key: String(canChangeItemPrice), initial: { order, notes: [], payments: [], audit: [] } as unknown as Detail, capabilities })));
      await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Adjust Pricing / Fee"))!.click());
      const price = container.querySelector<HTMLInputElement>('input[name="itemEuros"]')!;
      expect(price.readOnly, `canChangeItemPrice=${canChangeItemPrice}`).toBe(!canChangeItemPrice);
      expect(container.textContent?.includes("Change agreed item prices permission")).toBe(!canChangeItemPrice);
      expect(container.querySelector<HTMLInputElement>('input[name="feeEuros"]')!.readOnly).toBe(false);
    }
  });

  it("locks the agreed price on the edit form without orders.pricing", async () => {
    for (const canChangeItemPrice of [false, true]) {
      await act(async () => root.render(createElement(OrderEditForm, { key: String(canChangeItemPrice), initial: order as never, products: products as never, canChangeItemPrice, shopToday: "2026-12-23" })));
      const override = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.closest("label")?.textContent?.includes("Override catalog price"))!;
      // The order's agreed 20,00 € differs from the 25,00 € catalog price, so the override starts on.
      expect(override.checked).toBe(true);
      const agreed = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((input) => input.closest("label")?.textContent?.includes("Agreed items price"))!;
      expect(agreed.disabled, `canChangeItemPrice=${canChangeItemPrice}`).toBe(!canChangeItemPrice);
      // Turning the override off (back to the catalog price) stays allowed either way.
      expect(override.disabled).toBe(false);
    }
  });
});

describe("order edit keeps what was sold (#713, #720)", () => {
  it("offers the order's own inactive package and needs no price reason until the item or price changes", async () => {
    const resized = [{ product: { ...products[0].product, active: false }, packages: [{ ...products[0].packages[0], volumeMl: 3000, active: false }, { ...products[0].packages[0], id: "package-2", active: false }] }];
    await act(async () => root.render(createElement(OrderEditForm, { initial: order as never, products: resized as never, canChangeItemPrice: true, shopToday: "2026-12-23" })));
    const [product, variant] = [...container.querySelectorAll("select")];
    expect([product.value, variant.value]).toEqual(["product-1", "package-1"]);
    expect([...variant.options].map((option) => option.value)).toEqual(["package-1"]);
    expect(container.textContent).toContain("No volume capacity change required");
    const reason = container.querySelector<HTMLInputElement>('input[placeholder^="Discount"]')!;
    expect(reason.required).toBe(false);

    const quantity = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((input) => input.closest("label")?.textContent?.includes("Quantity"))!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(quantity, "2");
      quantity.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(reason.required).toBe(true);
    expect(container.textContent).not.toContain("No volume capacity change required");
  });
});

describe("order edit during a pause (#880)", () => {
  const large = [{ ...products[0], packages: [...products[0].packages, { ...products[0].packages[0], id: "package-10", labelFi: "10 L", volumeMl: 10000 }] }];
  const set = (input: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  const guard = () => container.querySelector('[aria-label="Capacity check"]')!.textContent!;
  const variant = () => container.querySelectorAll("select")[1];
  const open = (values: object) => act(async () => root.render(createElement(OrderEditForm, { initial: order as never, products: large as never, shopToday: "2026-12-23", ...values })));

  it.each([["ASSIGNMENT_NOT_ACTIVE", "Harvest paused"], ["SEASON_NOT_ACTIVE", "Season paused"]] as const)("warns before saving that more litres will be refused (%s)", async (reason, label) => {
    await open({ pausedHarvests: [{ productId: "product-1", startDate: "2099-08-10", endDate: "2099-08-20", reason, archived: false }] });
    expect(guard()).toContain(label);
    expect(guard()).toContain("You can keep or lower the litres");
    expect(guard()).not.toContain("Capacity OK");
    await set(variant(), "package-10");
    expect(guard()).toContain("Litres cannot be added");
    expect(guard()).not.toContain("Reserving");
    // The page may be older than a resume, so the server decides.
    expect([...container.querySelectorAll("button")].find((button) => button.textContent === "Save order")!.disabled).toBe(false);
  });

  it("does not offer to resume a harvest archived while paused", async () => {
    await open({ pausedHarvests: [{ productId: "product-1", startDate: "2099-08-10", endDate: "2099-08-20", reason: "ASSIGNMENT_NOT_ACTIVE", archived: true }] });
    await set(variant(), "package-10");
    expect(guard()).toContain("Litres cannot be added");
    expect(guard()).toContain("archived while paused");
    expect(guard()).not.toContain("resume");
  });

  it("gets the pause from the loaded edit data", async () => {
    const data = { detail: { order }, products: large, availabilityList: [], moveScope: null, pausedHarvests: [{ productId: "product-1", startDate: "2099-08-10", endDate: "2099-08-20", reason: "SEASON_NOT_ACTIVE", archived: false }], shopToday: "2026-12-23" };
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data })));
    await act(async () => root.render(createElement(OrderEditQueryLoader, { orderId: "order-1", canOverrideDeliveryFee: false, canChangeItemPrice: false })));
    expect(guard()).toContain("Season paused");
  });

  it("follows the chosen date and product, and stays quiet without a pause", async () => {
    const pausedHarvests = [{ productId: "product-1", startDate: "2099-08-15", endDate: "2099-08-20", reason: "ASSIGNMENT_NOT_ACTIVE", archived: false }, { productId: "product-2", startDate: "2099-08-01", endDate: "2099-08-31", reason: "ASSIGNMENT_NOT_ACTIVE", archived: false }];
    await open({ pausedHarvests });
    expect(guard()).toContain("Capacity OK");
    const date = container.querySelector<HTMLInputElement>('input[type="date"]')!;
    await set(date, "2099-08-15");
    expect(guard()).toContain("Harvest paused");
    await set(date, "2099-08-21");
    expect(guard()).toContain("Capacity OK");
  });
});

describe("a refused order edit (#884)", () => {
  const pickup = { ...order, fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, itemSubtotalCents: 2500 };
  const guard = () => container.querySelector('[aria-label="Capacity check"]')!.textContent!;
  const field = (label: string) => [...container.querySelectorAll("label")].find((item) => item.textContent?.startsWith(label))!.querySelector("input")!;
  const set = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const open = (initial: object = pickup) => act(async () => root.render(createElement(OrderEditForm, { initial: initial as never, products: products as never, shopToday: "2026-12-23" })));
  /** Saves from the quantity field and returns the message that was scrolled to and focused. */
  async function refusedSave() {
    field("Quantity").focus();
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockClear();
    await submit();
    const alert = container.querySelector('[role="alert"]');
    expect(document.activeElement).toBe(alert);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect((scroll.mock.contexts[0] as Element).contains(alert)).toBe(true);
    return alert?.textContent;
  }

  beforeEach(() => {
    vi.mocked(globalThis.fetch).mockImplementation(async (_url, init) => init?.method === "PATCH"
      ? new Response(JSON.stringify({ code: "CAPACITY_CHANGED", message: "Not enough litres left" }), { status: 409 })
      : new Response(JSON.stringify({ data: [] })));
  });

  it("brings the server's reason into view each time, and keeps the entered values", async () => {
    await open();
    await set(field("Quantity"), "3");
    expect(await refusedSave()).toBe("Not enough litres left");
    expect(await refusedSave()).toBe("Not enough litres left");
    expect(field("Quantity").value).toBe("3");
  });

  it.each([
    ["street address", { ...order, streetAddress: "" }, null, "Street address is required"],
    ["date", pickup, ["input[type=date]", "2020-01-01"], "Fulfillment date must be"],
    // The message used to show only while the catalog price was overridden.
    ["phone number", pickup, ["input[type=tel]", "12"], "Enter a valid phone number"],
  ] as const)("brings a wrong %s into view each time, without calling the server", async (_field, initial, change, message) => {
    await open(initial);
    if (change) await set(container.querySelector<HTMLInputElement>(change[0])!, change[1]);
    expect(await refusedSave()).toContain(message);
    expect(await refusedSave()).toContain(message);
    expect(vi.mocked(globalThis.fetch).mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
    expect(guard()).toContain("Capacity OK");
  });

  it("says the order is not saved until the next edit", async () => {
    await open({ ...pickup, mobile: "040 123 4567" });
    // Saving with Enter in the phone field moves focus away, which rewrites the number. That is not an edit.
    await act(async () => field("Mobile phone").focus());
    await submit();
    expect(field("Mobile phone").value).toBe("+358401234567");
    expect(guard()).toContain("Not saved");
    expect(guard()).not.toContain("Capacity OK");
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Delivery"))!.click());
    expect(guard()).toContain("Capacity OK");
    expect(guard()).not.toContain("Not saved");
  });
});

describe("order edit dates (#688)", () => {
  const orderPatches = () => vi.mocked(globalThis.fetch).mock.calls.filter(([, init]) => init?.method === "PATCH");
  async function submit() {
    await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it("saves detail edits on an order dated months ahead and checks only a changed date", async () => {
    // Far beyond the old 7-day limit; a pickup order needs no delivery fee or address.
    const ahead = { ...order, fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, itemSubtotalCents: 2500 };
    await act(async () => root.render(createElement(OrderEditForm, { initial: ahead as never, products: products as never, shopToday: "2026-12-23" })));
    const date = container.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect([date.min, date.max]).toEqual(["2026-12-23", ""]);

    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent ?? "").not.toMatch(/Fulfillment date/);
    expect(orderPatches()).toHaveLength(1);
  });

  it("keeps a moved date inside the order's harvest window and out of the past", async () => {
    const { fulfillmentDateError, orderDateBounds } = await import("@/app/admin/orders/[id]/edit/order-edit-view");
    const window = { kind: "WINDOW" as const, nameFi: "Elo", startDate: "2099-08-10", endDate: "2099-08-20" };
    expect(orderDateBounds("2026-12-23", "2099-08-14", window)).toEqual({ min: "2099-08-10", max: "2099-08-20" });
    // An unchanged past date stays valid in the picker, but a new date in the past does not.
    expect(orderDateBounds("2099-08-16", "2099-08-14", null)).toEqual({ min: "2099-08-14" });
    expect(fulfillmentDateError("2099-08-14", "2099-08-14", "2099-08-16", null)).toBeNull();
    expect(fulfillmentDateError("2099-08-15", "2099-08-14", "2099-08-16", null)).toMatch(/2099-08-16 or later/);
    expect(fulfillmentDateError("2099-08-21", "2099-08-14", "2026-12-23", window)).toMatch(/harvest window/);
    expect(fulfillmentDateError("2099-08-20", "2099-08-14", "2026-12-23", window)).toBeNull();
  });
});

describe("missing fee on a delivered order (#717)", () => {
  it("offers Set Delivery Fee once, to staff who may update orders, and saves only the fee", async () => {
    const capabilities = { canUpdate: true, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };
    const show = (key: string, change: Record<string, unknown>, canUpdate = true) => act(async () => root.render(createElement(OrderDetailView, { key, initial: { order: { ...order, status: "DELIVERED", ...change }, notes: [], payments: [], audit: [] } as unknown as Detail, capabilities: { ...capabilities, canUpdate } })));
    const button = () => [...container.querySelectorAll("button")].find((item) => item.textContent?.includes("Set Delivery Fee"));
    await show("priced", { deliveryFeeCents: 0, finalTotalCents: 2000 });
    expect(button()).toBeUndefined();
    await show("cancelled", { status: "CANCELLED" });
    expect(button()).toBeUndefined();
    await show("reader", {}, false);
    expect(button()).toBeUndefined();

    await show("missing", {});
    await act(async () => button()!.click());
    const fee = container.querySelector<HTMLInputElement>('input[name="feeEuros"]')!;
    expect(fee.required).toBe(true);
    fee.value = "5.50";
    await act(async () => { fee.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(vi.mocked(fetch).mock.calls[0]).toEqual(["/api/admin/orders/order-1/delivery-fee", expect.objectContaining({ method: "PUT", body: JSON.stringify({ expectedVersion: 1, deliveryFeeCents: 550 }) })]);
  });
});

describe("method and fee controls after dispatch or payment (#767, #794)", () => {
  const priced = { ...order, deliveryFeeCents: 500, finalTotalCents: 2500 };
  const edit = async (key: string, props: Record<string, unknown>) => {
    await act(async () => root.render(createElement(OrderEditForm, { key, products: products as never, shopToday: "2026-12-23", ...props } as never)));
    return [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Pickup"))!;
  };

  it("offers Pickup on the edit form only when the server would accept it, and says why not", async () => {
    expect((await edit("unpaid", { initial: priced })).disabled).toBe(false);
    expect((await edit("free", { initial: { ...priced, deliveryFeeCents: 0 }, hasRecordedPayment: true })).disabled).toBe(false);
    expect((await edit("override", { initial: priced, hasRecordedPayment: true, canOverrideDeliveryFee: true })).disabled).toBe(false);
    expect((await edit("paid", { initial: priced, hasRecordedPayment: true })).disabled).toBe(true);
    expect(container.textContent).toMatch(/would remove the agreed delivery fee/);
    expect((await edit("dispatched", { initial: { ...priced, status: "OUT_FOR_DELIVERY" }, canOverrideDeliveryFee: true })).disabled).toBe(true);
    expect(container.textContent).toMatch(/out for delivery can't become a pickup/);
  });

  it("requires a fee once the order is dispatched, and blocks Mark Delivered without a total", async () => {
    const capabilities = { canUpdate: true, canTransition: true, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: true, canChangeItemPrice: true };
    for (const [status, required] of [["READY", false], ["OUT_FOR_DELIVERY", true]] as const) {
      await act(async () => root.render(createElement(OrderDetailView, { key: status, initial: { order: { ...priced, status }, notes: [], payments: [], audit: [] } as unknown as Detail, capabilities })));
      await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Adjust Pricing / Fee"))!.click());
      expect(container.querySelector<HTMLInputElement>('input[name="feeEuros"]')!.required, status).toBe(required);
    }
    for (const finalTotalCents of [null, 2500]) {
      await act(async () => root.render(createElement(OrderDetailView, { key: String(finalTotalCents), initial: { order: { ...order, status: "OUT_FOR_DELIVERY", finalTotalCents }, notes: [], payments: [], audit: [] } as unknown as Detail, capabilities })));
      const deliver = [...container.querySelectorAll("button")].filter((button) => button.textContent?.includes("Mark Delivered"));
      expect(deliver).toHaveLength(2);
      for (const button of deliver) expect(button.disabled).toBe(finalTotalCents === null);
      expect(container.textContent?.includes("Resolve the order total before handover")).toBe(finalTotalCents === null);
    }
  });
});

describe("Record Refund on order detail (#523)", () => {
  it("posts the amount in cents, the method and the reason to the refund endpoint", async () => {
    const delivered = { ...order, status: "DELIVERED", deliveryFeeCents: 500, finalTotalCents: 2500 };
    const detail = {
      order: delivered, notes: [], audit: [],
      payments: [{ id: "p1", amountCents: 2500, method: "MOBILEPAY", kind: "PAYMENT", recordedAt: "2026-12-19T09:00:00.000Z" }],
      paymentSummary: { paidCents: 2500, refundedCents: 0, outstandingCents: 0, status: "PAID" },
    } as unknown as Detail;
    const capabilities = { canUpdate: false, canTransition: false, canRecordPayment: false, canRecordRefund: true, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };
    await act(async () => root.render(createElement(OrderDetailView, { initial: detail, capabilities })));
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Record Refund"))!.click());

    const amount = container.querySelector<HTMLInputElement>('input[name="refundEuros"]')!;
    const method = container.querySelector<HTMLSelectElement>('select[name="method"]')!;
    // Defaults: the refundable amount and the method of the last payment.
    expect(amount.value).toBe("25.00");
    expect(method.value).toBe("MOBILEPAY");
    amount.value = "12.35";
    container.querySelector<HTMLInputElement>('input[name="reason"]')!.value = " Crushed berries ";
    await act(async () => { amount.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

    expect(vi.mocked(fetch).mock.calls[0]).toEqual(["/api/admin/orders/order-1/refund", expect.objectContaining({ method: "POST" })]);
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({ amountCents: 1235, method: "MOBILEPAY", reason: "Crushed berries", idempotencyKey: expect.any(String) });
  });
});
