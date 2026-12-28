// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { PickupTerminal } from "@/app/admin/orders/list/pickup-terminal";
import { shownText } from "./shown-text";

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki" }).format(new Date());
const order = {
  id: "order-1", publicReference: "ORD-1001", status: "READY", version: 1, customerName: "Aino Korhonen", mobile: "+358401234567", email: null,
  fulfillmentDate: today, fulfillmentMethod: "PICKUP", productNameFi: "Mustikka", packageLabelFi: "1 L", volumeMl: 1000, quantity: 1,
  itemSubtotalCents: 4500, deliveryFeeCents: 0, finalTotalCents: 4500, orderSource: "WEBSITE", pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null,
};
const detail = (paidCents: number) => ({
  order, notes: [], audit: [], payments: paidCents ? [{ id: "p1", amountCents: paidCents, method: "CASH", kind: "PAYMENT", recordedAt: "2026-12-19T09:00:00.000Z" }] : [],
  paymentSummary: { paidCents, refundedCents: 0, outstandingCents: 4500 - paidCents, status: paidCents < 4500 ? "UNPAID" : "PAID" },
}) as unknown as Detail;
const capabilities = { canUpdate: false, canTransition: false, canRecordPayment: true, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };

let container: HTMLDivElement;
let root: Root;
/** What the server holds, whether or not its answer arrived. */
let serverPaidCents = 0;
let onPost: () => Promise<Response>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  serverPaidCents = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => init?.method === "POST" ? onPost() : Promise.resolve(new Response(JSON.stringify({ data: detail(serverPaidCents) }))));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const button = (text: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(text));
const click = (text: string) => act(async () => button(text)!.click());
const posts = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(init!.body as string) as { idempotencyKey: string; amountCents: number });
const reads = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method !== "POST").length;
async function confirmPayment(amount: string) {
  const input = document.querySelector<HTMLInputElement>('input[name="paymentEuros"]')!;
  input.value = amount;
  await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}
const lostAfter = (paidCents: number) => async () => { serverPaidCents = paidCents; throw new TypeError("Failed to fetch"); };
const recorded = async () => new Response(JSON.stringify({ data: { id: "p1" } }), { status: 201 });

describe("Record Payment on the order page (#791)", () => {
  it("retries with the same key after a lost answer, shows the reloaded balance, and uses a new key for the next dialog", async () => {
    await act(async () => root.render(createElement(OrderDetailView, { initial: detail(0), capabilities })));
    await click("Record Payment");
    onPost = lostAfter(1000);
    await confirmPayment("10.00");
    expect(reads()).toBe(1);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toMatch(/will not be recorded twice/);
    expect(dialog.textContent).toContain("35,00");
    expect(dialog.querySelector<HTMLInputElement>('input[name="paymentEuros"]')!.value).toBe("10.00");

    onPost = recorded;
    await confirmPayment("10.00");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click("Record Payment");
    await confirmPayment("10.00");

    const keys = posts().map((body) => body.idempotencyKey);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("closes with an explanation when the reloaded order shows nothing left to pay", async () => {
    await act(async () => root.render(createElement(OrderDetailView, { initial: detail(0), capabilities })));
    await click("Record Payment");
    onPost = lostAfter(4500);
    await confirmPayment("45.00");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toMatch(/connection was lost.*reloaded/i);
  });

  it("keeps the key after a refusal, and treats a server failure like a lost answer", async () => {
    await act(async () => root.render(createElement(OrderDetailView, { initial: detail(0), capabilities })));
    await click("Record Payment");
    onPost = async () => new Response(JSON.stringify({ code: "PAYMENT_EXCEEDS_TOTAL", message: "Payment exceeds order total" }), { status: 409 });
    await confirmPayment("50.00");
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Payment exceeds order total");
    expect(reads()).toBe(0);
    onPost = async () => new Response("<html>Bad gateway</html>", { status: 502 });
    await confirmPayment("45.00");
    expect(document.querySelector('[role="dialog"]')!.textContent).toMatch(/will not be recorded twice/);
    expect(reads()).toBe(1);
    expect(new Set(posts().map((body) => body.idempotencyKey)).size).toBe(1);
  });
});

it("retries a pickup-desk payment with the same key, refreshes the list, and uses a new key for the next one (#791)", async () => {
  const onRefresh = vi.fn();
  const row = { ...order, archived: false, paidCents: 0, outstandingCents: 4500, paymentStatus: "UNPAID" };
  await act(async () => root.render(createElement(PickupTerminal, { orders: [row] as never, canTransition: true, canRecordPayment: true, canReadPayments: true, onRefresh })));
  const confirm = () => act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((item) => shownText(item) === "Record payment")!.click());

  await click("Cash");
  onPost = lostAfter(4500);
  await confirm();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toMatch(/will not be recorded twice/);
  onPost = recorded;
  await confirm();
  await click("Cash");
  expect(document.querySelector('[role="alertdialog"]')!.textContent).not.toMatch(/will not be recorded twice/);
  await confirm();

  const keys = posts().map((body) => body.idempotencyKey);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});
