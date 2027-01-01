// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PackingBoard } from "@/app/admin/orders/list/packing-board";
import type { AdminOrder } from "@/app/admin/orders/types/admin-order";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
let root: Root;

const order = (id: string, status: string) => ({ id, status, publicReference: id, customerName: `Customer ${id}`, mobile: "", fulfillmentDate: "2027-07-05", fulfillmentMethod: "PICKUP", productId: "p1", productNameEn: "Blueberry", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000, version: 1 }) as unknown as AdminOrder;
async function show(orders: AdminOrder[], phone: boolean) {
  const nothing = () => undefined;
  await act(async () => root.render(<PackingBoard orders={orders} products={[]} phone={phone} canTransition canUpdate isMoving={() => false} onMove={nothing} onAsk={nothing} onPrint={nothing} />));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-05T06:00:00Z") });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

it.each([["computer", false], ["phone", true]])("says on a %s how many orders of today nobody has confirmed, and leads to them (#931)", async (_name, phone) => {
  await show([order("new-1", "NEW"), order("new-2", "NEW"), order("confirmed", "CONFIRMED")], phone);
  expect(document.body.textContent).toContain("2 orders for today are not confirmed yet.");
  const link = [...document.querySelectorAll("a")].find(({ textContent }) => textContent === "Show them")!;
  expect(link.getAttribute("href")).toBe("/admin/orders?view=NEEDS_CONFIRMATION&from=2027-07-05&to=2027-07-05");
  expect(document.body.textContent).not.toContain("Customer new-1");

  await show([order("new-1", "NEW")], phone);
  expect(document.body.textContent).toContain("1 order for today is not confirmed yet.");
  await show([order("confirmed", "CONFIRMED"), order("cancelled", "CANCELLED")], phone);
  expect(document.body.textContent).not.toContain("not confirmed yet");
});
