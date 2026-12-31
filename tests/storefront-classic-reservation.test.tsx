// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderForm } from "@/app/[locale]/_looks/classic/order-form";
import type { PublicProduct } from "@/app/[locale]/_shop/catalog";

const day = (date: string, litres: number) => ({ date, remainingMl: litres * 1000, acceptsOrders: true, soldOut: false });
const size = (id: string, litres: number, euros: number) => ({ id, label: `${litres} litraa`, volumeMl: litres * 1000, priceCents: euros * 100, isDefault: id === "ten" });
const berry = (litres: number, euros: number, more: Partial<PublicProduct> = {}): PublicProduct => ({ id: "blue", name: "Mustikka", description: "", media: [], packages: [size("ten", litres, euros), size("five", 5, 25)], dates: [day("2027-08-04", 11), day("2027-08-05", 128)], ...more });

let root: Root;
let sent: Array<Record<string, unknown>>;
let now: PublicProduct | undefined;
let code = "PACKAGE_CHANGED";
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  code = "PACKAGE_CHANGED";
  HTMLElement.prototype.scrollIntoView = () => undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    if (String(address).startsWith("/api/public/catalog?")) return now ? Response.json({ data: { products: [now] } }) : Response.json({}, { status: 500 });
    sent.push(JSON.parse(String(init!.body)));
    return Response.json({ code }, { status: 409 });
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<OrderForm locale="fi" products={[berry(10, 40)]} pickup={{ name: "Tori", address: "Tori 1", instructions: "", time: "17:00" }} idempotencyKey="key-1" contact={{ phone: "", email: "", hours: "" }} country="FI" usualCity="" paymentMethods={["CASH"]} today="2027-08-03" />));
  document.querySelector<HTMLInputElement>('[name="customerName"]')!.value = "Aino Laine";
  document.querySelector<HTMLInputElement>('[name="mobile"]')!.value = "040 555 0110";
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const plain = (selector: string) => document.querySelector(selector)!.textContent!.replaceAll("\u00a0", " ");
const send = async () => { await act(async () => document.querySelector("form")!.requestSubmit()); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
const press = (name: string) => act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click());
const submit = () => document.querySelector<HTMLButtonElement>("[type=submit]")!;

describe("the one-page form, after a size changed (#1365, #1366)", () => {
  it("shows the new price and sends again with the same key", async () => {
    now = berry(10, 45);
    await send();
    expect(plain(".form-error")).toBe("Marjojen hinta on nyt 45,00 €. Hinta oli 40,00 €, kun avasit sivun. Varausta ei ole vielä tehty, ja tietosi ovat tallessa. Jos uusi hinta sopii, lähetä uudelleen.");
    expect(plain(".summary-total strong")).toBe("45,00 €");
    expect(document.querySelector<HTMLInputElement>('[name="customerName"]')!.value).toBe("Aino Laine");
    await send();
    expect(sent.map(({ shownSubtotalCents, shownVolumeMl, fulfillmentDate, idempotencyKey }) => [shownSubtotalCents, shownVolumeMl, fulfillmentDate, idempotencyKey])).toEqual([[4000, 10_000, "2027-08-04", "key-1"], [4500, 10_000, "2027-08-04", "key-1"]]);
  });

  it("offers one of a size that is not 10 litres any more", async () => {
    await press("Lisää määrää");
    now = berry(8, 40);
    code = "INVALID_QUANTITY";
    await send();
    expect(plain(".form-error")).toContain("Koko on nyt 8 l ja hinta 40,00 €. Valitsit 2 × 10 l, yhteensä 80,00 €. Tätä kokoa voi varata vain yhden.");
    await send();
    expect(sent[1]).toMatchObject({ packageId: "ten", quantity: 1, shownSubtotalCents: 4000, shownVolumeMl: 8000 });
  });

  it("chooses no other day or size by itself when the new litres do not fit", async () => {
    now = berry(12, 40);
    await send();
    expect(plain(".form-error")).toBe("Koko on nyt 12 l. Se oli 10 l, kun avasit sivun. Hinta on sama, 40,00 €. Päivälle ke 4.8. ei ole tarpeeksi jäljellä. Valitse toinen päivä. Kaikki muu on tallessa.");
    expect([submit().disabled, plain(".summary-selection small")]).toEqual([true, "12 litraa · 1 kpl · päivä valitsematta"]);
    await send();
    expect(sent).toHaveLength(1);
  });

  it("keeps the form and the size when it fits no day at all", async () => {
    now = berry(200, 40, { packages: [size("ten", 200, 40), size("five", 5, 25)] });
    await send();
    expect(plain(".summary-selection small")).toContain("200 litraa");
    expect([submit().disabled, document.querySelector<HTMLInputElement>('[name="customerName"]')!.value]).toEqual([true, "Aino Laine"]);
  });

  it("says that it was not sent when the sizes cannot be read", async () => {
    now = undefined;
    await send();
    expect(plain(".form-error")).not.toContain("on nyt");
    expect(plain(".summary-total strong")).toBe("40,00 €");
  });
});
