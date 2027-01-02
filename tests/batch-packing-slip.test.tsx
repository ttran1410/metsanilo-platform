// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BatchPackingSlip } from "@/app/admin/orders/list/batch-packing-slip";
import type { AdminOrder } from "@/app/admin/orders/types/admin-order";
import { CLOSED_ORDER_STATUSES } from "@/domain/order-transitions";

// #719: the slip lists only what still has to be packed.
let container: HTMLDivElement;
let root: Root;
const DATE = "2099-08-10";

function order(id: string, status: string, patch: Partial<AdminOrder> = {}) {
  return { id, status, publicReference: id, customerName: `Customer ${id}`, mobile: "", fulfillmentDate: DATE, fulfillmentMethod: "PICKUP", productId: "p1", productNameEn: "Blueberry", packageLabelEn: "10 litres", pickupName: "Yard", pickupAddress: "Test street 1", quantity: 1, volumeMl: 10000, ...patch } as AdminOrder;
}
async function render(orders: AdminOrder[]) {
  await act(async () => root.render(createElement(BatchPackingSlip, { orders, date: DATE, onClose: () => {} })));
  return container.textContent!;
}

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

it("packs every open order of the day and none that is closed", async () => {
  const open = ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"].map((status) => order(status, status));
  const closed = CLOSED_ORDER_STATUSES.map((status) => order(status, status, { volumeMl: 20000, packageLabelEn: "20 litres" }));
  const text = await render([...open, ...closed, order("tomorrow", "CONFIRMED", { fulfillmentDate: "2099-08-11" })]);
  expect(text).toContain("5 orders, 50 L");
  expect(text).toContain("Blueberry, 10 litres550 L");
  expect(text).not.toContain("20 litres");
  expect(text).not.toContain("Customer tomorrow");
});

it.each(CLOSED_ORDER_STATUSES)("says there is nothing to pack when the only order is %s", async (status) => {
  const text = await render([order("only", status)]);
  expect(text).toContain("Nothing left to pack");
  expect(text).not.toContain("Customer only");
  expect([...container.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Close"]);
});

it("adds up two berries in the same package apart, and groups by the order's own pickup place (#919)", async () => {
  const text = await render([
    order("a", "CONFIRMED", { quantity: 2, volumeMl: 20000, mobile: "+358401234567" }),
    order("b", "CONFIRMED", { productNameEn: "Lingonberry", pickupName: "Market" }),
    order("c", "CONFIRMED", { fulfillmentMethod: "DELIVERY", streetAddress: "Road 2", postalCode: "28100", city: "Pori" }),
  ]);
  expect(text).toContain("Blueberry, 10 litres330 L");
  expect(text).toContain("Lingonberry, 10 litres110 L");
  expect(text).toContain("2 × 10 L");
  expect(text).toContain("a · +358 40 123 4567");
  expect([...container.querySelectorAll("caption")].map((caption) => caption.firstChild!.textContent!.trim())).toEqual(["Packages", "Pickup: Yard, Test street 1", "Pickup: Market, Test street 1", "Delivery"]);
  expect(text).toContain("Road 2, 28100 Pori");
});

it("prints the customer's message under the name, and never the reason staff gave for a past order (#1156)", async () => {
  await render([order("a", "CONFIRMED", { notes: "Two small bags,\nplease" }), order("b", "CONFIRMED", { notes: " " }), order("c", "CONFIRMED", { notes: "Paper record", historicalEntry: true })]);
  const cells = [...container.querySelectorAll("tr:has(i) td:nth-child(2)")].map((cell) => cell.textContent);
  expect(cells[0]).toMatch(/^Customer a.*Message from the customer: Two small bags,\nplease$/s);
  expect(cells.slice(1).join()).not.toMatch(/Message|Paper record/);
});

// #991: on a busy day the slip is longer than the screen.
function Opener({ orders }: { orders: AdminOrder[] }) {
  const [shown, setShown] = useState(false);
  return createElement("div", null,
    createElement("button", { onClick: () => setShown(true) }, "Print packing slip"),
    shown && createElement(BatchPackingSlip, { orders, date: DATE, onClose: () => setShown(false) }));
}
async function openSlip(orders: AdminOrder[]) {
  await act(async () => root.render(createElement(Opener, { orders })));
  const opener = container.querySelector("button")!;
  opener.focus();
  await act(async () => opener.click());
  return opener;
}
const slip = () => container.querySelector<HTMLElement>("[role=dialog]");
const press = (key: string, shiftKey = false) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })); });
const busyDay = Array.from({ length: 30 }, (_, index) => order(`o${index}`, "CONFIRMED"));

it("closes with Escape and gives the focus back to the button that opened it (#991)", async () => {
  const opener = await openSlip(busyDay);
  expect(slip()!.contains(document.activeElement)).toBe(true);
  await press("Escape");
  expect(slip()).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it("starts on the list, so the keyboard can scroll it, and keeps the buttons outside it (#991)", async () => {
  await openSlip(busyDay);
  const list = document.activeElement as HTMLElement;
  expect(list.querySelectorAll("tbody td i")).toHaveLength(30);
  expect(document.getElementById(list.getAttribute("aria-labelledby")!)!.textContent).toContain("Packing slip");
  expect(list.querySelector("button")).toBeNull();
  // The list is a stop in the dialog's own Tab circle.
  await press("Tab", true);
  expect(document.activeElement!.textContent).toBe("Print");
  await press("Tab");
  expect(document.activeElement).toBe(list);
});

it("names a test order on the paper, and leaves it out of every sum (#1509)", async () => {
  const text = await render([order("a", "CONFIRMED"), order("b", "CONFIRMED", { isTest: true })]);
  expect(text).toContain("1 order, 10 L. Orders with the word TEST are not real. Do not pack them.");
  expect(text).toContain("Blueberry, 10 litres110 L");
  expect([...container.querySelectorAll("caption span")].map((sum) => sum.textContent)).toEqual(["1 order, 10 L"]);
  expect(text).toContain("TEST, Customer b");
  expect(text).not.toContain("TEST, Customer a");
  expect(await render([order("a", "CONFIRMED")])).not.toContain("TEST");
});
