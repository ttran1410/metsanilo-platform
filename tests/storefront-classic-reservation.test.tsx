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
let now: PublicProduct | PublicProduct[] | undefined;
let code = "PACKAGE_CHANGED";
let receipt: object | undefined;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  code = "PACKAGE_CHANGED";
  receipt = undefined;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    if (String(address).startsWith("/api/public/catalog?")) return now ? Response.json({ data: { products: [now].flat() } }) : Response.json({}, { status: 500 });
    sent.push(JSON.parse(String(init!.body)));
    return receipt ? Response.json({ data: receipt }, { status: 201 }) : Response.json({ code }, { status: 409 });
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

it.each([["pickup", { pickup: { name: "Tori", address: "Tori 1", instructions: "", time: "17:00" }, delivery: null }, "Noutopäivä"], ["delivery", { pickup: null, delivery: { streetAddress: "Tie 1", postalCode: "28100", city: "Pori" } }, "Toimituspäivä"]])("calls the day of a %s by its name on the receipt (#1402)", async (_, how, name) => {
  receipt = { publicReference: "R-1", productName: "Mustikka", packageLabel: "10 l", volumeMl: 10_000, itemSubtotalCents: 4000, fulfillmentDate: "2027-08-04", ...how };
  await send();
  expect(plain("section").match(/([NT][a-z]+päivä): /)![1]).toBe(name);
});

it("says that reservations are paused for a berry whose harvest is, and it cannot be chosen (#1463)", async () => {
  await act(async () => root.render(<OrderForm key="paused" locale="fi" products={[berry(10, 40, { dates: [], harvestPaused: true }), berry(10, 40, { id: "other" })]} pickup={{ name: "Tori", address: "Tori 1", instructions: "", time: "17:00" }} idempotencyKey="key-2" contact={{ phone: "", email: "", hours: "" }} country="FI" usualCity="" paymentMethods={["CASH"]} today="2027-08-03" />));
  expect(plain(".reserve-product-card")).toContain("Varaukset tauolla");
  expect(document.querySelector<HTMLInputElement>('[name="productId"]')!.disabled).toBe(true);
});

it("says that the pickup time is the latest one, in the form and on the receipt (#1421)", async () => {
  expect(plain(".pickup-card")).toContain("Klo 17.00 mennessä");
  receipt = { publicReference: "R-1", productName: "Mustikka", packageLabel: "10 l", volumeMl: 10_000, itemSubtotalCents: 4000, fulfillmentDate: "2027-08-04", pickup: { name: "Tori", address: "Tori 1", instructions: "", time: "17:00" }, delivery: null };
  await send();
  expect(plain("section")).toContain("Klo 17.00 mennessä");
});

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

describe("the one-page form, after the shop refused the day or the berry (#922)", () => {
  const chosen = (name: string) => [...document.querySelectorAll<HTMLInputElement>(`[name="${name}"]`)].map((radio) => [radio.value, radio.checked]);
  const typed = () => ["customerName", "mobile"].map((name) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value);
  const choose = (name: string, value: string) => act(async () => document.querySelector<HTMLInputElement>(`[name="${name}"][value="${value}"]`)!.click());
  const cranberry = berry(10, 60, { id: "cran", name: "Karpalo", packages: [{ ...size("ten", 10, 60), id: "cran-ten" }] });

  it.each(["DATE_CLOSED", "SOLD_OUT", "CAPACITY_CHANGED", "SAME_DAY_CUTOFF", "NOT_AVAILABLE"])("offers the days as they are now after %s, and chooses none for the customer", async (refusal) => {
    code = refusal;
    now = berry(10, 40, { dates: [{ ...day("2027-08-04", 11), acceptsOrders: false }, day("2027-08-05", 128), day("2027-08-06", 128)] });
    await send();
    expect(chosen("fulfillmentDate")).toEqual([["2027-08-05", false], ["2027-08-06", false]]);
    expect([submit().disabled, typed()]).toEqual([true, ["Aino Laine", "040 555 0110"]]);
    expect(document.activeElement).toBe(document.querySelector(".form-error"));
    await choose("fulfillmentDate", "2027-08-06");
    await send();
    expect(sent.map(({ fulfillmentDate, idempotencyKey }) => [fulfillmentDate, idempotencyKey])).toEqual([["2027-08-04", "key-1"], ["2027-08-06", "key-1"]]);
  });

  it("says so when the size has another price too", async () => {
    code = "SOLD_OUT";
    now = berry(10, 45, { dates: [day("2027-08-05", 128)] });
    await send();
    expect(plain(".form-error")).toBe("Tälle päivälle ei ole enää riittävästi kapasiteettia. Valitse toinen päivä. Marjojen hinta on nyt 45,00 €. Hinta oli 40,00 €, kun avasit sivun.");
    expect(plain(".summary-total strong")).toBe("45,00 €");
  });

  it("returns to the customer's own day when fewer buckets fit it", async () => {
    await press("Lisää määrää");
    await choose("fulfillmentDate", "2027-08-05");
    code = "CAPACITY_CHANGED";
    now = berry(10, 40, { dates: [day("2027-08-04", 30), day("2027-08-05", 11)] });
    await send();
    expect(chosen("fulfillmentDate")).toEqual([["2027-08-04", false]]);
    await press("Vähennä määrää");
    expect(chosen("fulfillmentDate")).toEqual([["2027-08-04", false], ["2027-08-05", true]]);
  });

  it("keeps the form and what was typed when the berry is gone, and lets the customer choose another", async () => {
    code = "NOT_AVAILABLE";
    now = [cranberry];
    await send();
    expect(plain(".form-error")).toBe("Tätä marjaa tai kokoa ei voi enää varata. Valitse toinen. Nimesi ja numerosi ovat tallessa.");
    expect([chosen("productId"), submit().disabled, typed()]).toEqual([[["cran", false]], true, ["Aino Laine", "040 555 0110"]]);
    await choose("productId", "cran");
    await send();
    expect(sent[1]).toMatchObject({ productId: "cran", packageId: "cran-ten", customerName: "Aino Laine" });
  });

  it("keeps the form when no berry is left", async () => {
    code = "NOT_AVAILABLE";
    now = [];
    await send();
    expect([submit().disabled, typed()]).toEqual([true, ["Aino Laine", "040 555 0110"]]);
  });

  it("chooses no other size when only the size is gone", async () => {
    code = "NOT_AVAILABLE";
    now = berry(10, 40, { packages: [size("five", 5, 25)] });
    await send();
    expect([chosen("packageId"), submit().disabled]).toEqual([[["five", false]], true]);
  });

  it("does not blame the number of litres when the berry has no open day", async () => {
    code = "DATE_CLOSED";
    now = berry(10, 40, { dates: [] });
    await send();
    expect(plain(".fulfillment-date-field")).toContain("Ei päiviä juuri nyt");
    expect(plain(".fulfillment-date-field")).not.toContain("kapasiteettia");
  });

  it("keeps the message and the day when the days cannot be read", async () => {
    code = "DATE_CLOSED";
    now = undefined;
    await send();
    expect(plain(".form-error")).toContain("Tätä päivää ei voi enää varata.");
    expect([chosen("fulfillmentDate"), submit().disabled]).toEqual([[["2027-08-04", true], ["2027-08-05", false]], false]);
  });
});
