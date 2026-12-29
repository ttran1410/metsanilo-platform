// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import { PickupTerminal } from "@/app/admin/orders/list/pickup-terminal";
import { shownText } from "./shown-text";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki" }).format(new Date());
const order = {
  id: "order-1", publicReference: "ORD-1001", status: "READY", version: 1, customerName: "Aino Korhonen", mobile: "+358401234567", email: null,
  fulfillmentDate: today, fulfillmentMethod: "PICKUP", productNameFi: "Mustikka", packageLabelFi: "1 L", volumeMl: 1000, quantity: 1,
  itemSubtotalCents: 4500, deliveryFeeCents: 0, finalTotalCents: 4500, orderSource: "WEBSITE", pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null,
};

let container: HTMLDivElement;
let root: Root;
let onPost: () => Promise<Response>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => init?.method === "POST" ? onPost() : Promise.resolve(new Response(JSON.stringify({ data: {} }))));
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
const lostAnswer = async () => { throw new TypeError("Failed to fetch"); };
const recorded = async () => new Response(JSON.stringify({ data: { id: "p1" } }), { status: 201 });

it("retries a pickup-desk payment with the same key, refreshes the list, and uses a new key for the next one (#791)", async () => {
  const onRefresh = vi.fn();
  const row = { ...order, archived: false, paidCents: 0, outstandingCents: 4500, paymentStatus: "UNPAID" };
  await act(async () => root.render(createElement(PickupTerminal, { orders: [row] as never, canTransition: true, canRecordPayment: true, canReadPayments: true, onRefresh })));
  const confirm = () => act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((item) => shownText(item) === "Record payment")!.click());

  await click("Cash");
  onPost = lostAnswer;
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
