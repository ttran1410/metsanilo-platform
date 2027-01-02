// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Reservation } from "@/app/[locale]/_looks/sato/reservation";
import type { PublicProduct } from "@/app/[locale]/_shop/catalog";
import { reservationWords } from "@/app/[locale]/_shop/reservation-words";
import { forgetReservationForTests, keepStepForOtherLanguage } from "@/app/[locale]/_shop/use-reservation-steps";
import type { ReservationSetup } from "@/app/[locale]/_shop/use-reservation";

const day = (date: string, litres: number) => ({ date, remainingMl: litres * 1000, acceptsOrders: true, soldOut: false });
const size = (id: string, litres: number, euros: number) => ({ id, label: id, volumeMl: litres * 1000, priceCents: euros * 100, isDefault: false });
const blue: PublicProduct = { id: "blue", name: "Mustikka", description: "", media: [], packages: [size("blue-10", 10, 47), size("blue-5", 5, 25)], dates: [day("2027-08-04", 40), day("2027-08-05", 128), day("2027-08-06", 8)] };
const lingon: PublicProduct = { ...blue, id: "lingon", name: "Puolukka", packages: [size("lingon-10", 10, 35)], dates: [day("2027-08-05", 20), day("2027-08-07", 60)] };
const setup = (more: Partial<ReservationSetup> = {}): ReservationSetup => ({
  locale: "fi", products: [blue, lingon], initialProductId: "blue", initialPackageId: "blue-10", pickup: { name: "Porin tori", address: "Kauppatori 1", instructions: "", time: "17:00" }, idempotencyKey: "key-1",
  contact: { phone: "+358401234567", email: "", hours: "" }, country: "FI", usualCity: "Pori", paymentMethods: ["CASH"], today: "2027-08-01", ...more,
});

let root: Root;
/** The browser's history, which happy-dom does not have. */
let entries: Array<{ state: unknown; address: string }>;
let position: number;
/** Whether the browser puts each entry's scroll position back, and where the page is now. */
let restoring: ScrollRestoration[];
let scrolledTo: number;
let sent: Array<Record<string, unknown>>;
let answer: () => Response | Promise<Response>;
/** What the shop says about its berries after a refusal. */
let products: () => Response;
const receipt = { publicReference: "R-1234", productName: "Mustikka", packageLabel: "10 l", volumeMl: 10_000, itemSubtotalCents: 4700, fulfillmentDate: "2027-08-05", pickup: { name: "Porin tori", address: "Kauppatori 1", instructions: "", time: "17:00" }, delivery: null };
const refused = (code: string, status: number, fieldErrors = {}) => Response.json({ code, message: "No", correlationId: "c", fieldErrors }, { status });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  entries = [{ state: null, address: "" }]; position = 0; sent = [];
  answer = () => Response.json({ data: receipt }, { status: 201 });
  products = () => { throw new TypeError("Failed to fetch"); };
  const write = (state: unknown, address?: string | URL | null) => ({ state, address: String(address ?? entries[position]?.address ?? "") });
  vi.spyOn(window.history, "pushState").mockImplementation((state, _title, address) => { entries = [...entries.slice(0, position + 1), write(state, address)]; restoring = [...restoring.slice(0, position + 1), restoring[position]]; position += 1; });
  vi.spyOn(window.history, "replaceState").mockImplementation((state, _title, address) => { entries[position] = write(state, address); });
  vi.spyOn(window.history, "back").mockImplementation(() => { setTimeout(() => move(-1), 0); });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => { if (String(address).startsWith("/api/public/catalog?")) return products(); sent.push(JSON.parse(String(init!.body))); return answer(); });
  scrolledTo = 0; restoring = ["auto"];
  Object.defineProperty(window.history, "scrollRestoration", { configurable: true, get: () => restoring[position], set: (value: ScrollRestoration) => { restoring[position] = value; } });
  window.scrollTo = ((to: ScrollToOptions) => { scrolledTo = to.top!; }) as typeof window.scrollTo;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  forgetReservationForTests();
  vi.restoreAllMocks();
});

function move(by: number) {
  position += by;
  window.dispatchEvent(new PopStateEvent("popstate", { state: entries[position].state }));
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
/** A new `key` is what a new load from the server gives. */
async function open(more: Partial<ReservationSetup> = {}) {
  const props = setup(more);
  await act(async () => root.render(<Reservation key={props.idempotencyKey} setup={props} footer={null}><i /></Reservation>));
  await settle();
}
const browser = async (by: number) => { await act(async () => move(by)); await settle(); };
/** Back to a step that was left at `y`: a browser puts that back after `popstate`, unless the entry says not to (#1371). */
async function comeBackTo(y: number) {
  let restores = false;
  await act(async () => { move(-1); restores = window.history.scrollRestoration === "auto"; });
  if (restores) scrolledTo = y;
  await settle();
}
const heading = () => document.querySelector("h1")!.textContent;
const text = () => document.querySelector("main")!.textContent!.replaceAll("\u00a0", " ");
const nameOf = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent)!.replaceAll("\u00a0", " ");
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => nameOf(item).startsWith(name))!;
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
async function type(name: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(`#${name}`)!;
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
}
const value = (name: string) => document.querySelector<HTMLInputElement>(`#${name}`)!.value;
const toDetails = async () => { await press("to 5.8."); await press("Jatka"); };
const DAY = "Mikä päivä sopii?";
const DETAILS = "Kenelle varaus tulee?";

describe("the steps", () => {
  it("asks berry, day and details one at a time, and chooses no day by itself", async () => {
    await open({ initialProductId: undefined, initialPackageId: undefined });
    expect(heading()).toBe("Mitä haluat varata?");
    await press("10 l ämpäri47 €");
    expect(heading()).toBe(DAY);
    expect(document.activeElement).toBe(document.querySelector("h1"));
    expect(entries[position].address).toBe("?product=blue&package=blue-10");
    expect(document.querySelectorAll('.sato-days [aria-pressed="true"]')).toHaveLength(0);
    expect(button("Valitse ensin päivä").disabled).toBe(true);
    await toDetails();
    expect(heading()).toBe(DETAILS);
    expect(entries).toHaveLength(3);
  });

  it.each([
    ["fi", "Klo 17.00 mennessä", "Porin tori, Kauppatori 1, klo 17.00 mennessä."],
    ["en", "By 17:00", "Porin tori, Kauppatori 1, by 17:00."],
  ] as const)("says in %s that the pickup time is the latest one, on every step (#1421)", async (locale, alone, inLine) => {
    const t = reservationWords[locale];
    await open({ locale, initialProductId: "blue", initialPackageId: "blue-10" });
    expect(document.querySelector(".sato-place p")!.textContent).toBe(`Kauppatori 1\n${alone}`);
    await act(async () => document.querySelector<HTMLButtonElement>(".sato-days button[aria-pressed]:not(:disabled)")!.click());
    await settle();
    await press(t.continue);
    expect(document.querySelector(".sato-summary")!.textContent).toContain(`Kauppatori 1\n${alone}`);
    await type("customerName", "Maija Testi");
    await type("mobile", "0401234567");
    await act(async () => document.querySelector("form")!.requestSubmit());
    await settle();
    expect(text()).toContain("R-1234");
    expect(text()).toContain(inLine);
  });

  it("says the same about every size: no days before a harvest, and full only when days exist (#1402)", async () => {
    const closed = { ...day("2027-08-05", 40), acceptsOrders: false };
    const sizes = async (dates: PublicProduct["dates"], locale: "fi" | "en" = "fi") => {
      await open({ locale, products: [{ ...blue, dates }], initialProductId: undefined, initialPackageId: undefined, idempotencyKey: crypto.randomUUID() });
      return [document.querySelector(".sato-berry-list .sato-choice small")?.textContent, document.querySelector(".sato-berry-list .sato-smaller li")!.textContent!.replaceAll("\u00a0", " ")];
    };
    expect(await sizes([])).toEqual(["Ei päiviä juuri nyt", "5 l, 25 €, ei päiviä juuri nyt"]);
    expect(await sizes([], "en")).toEqual(["No days right now", "5 l, €25, no days right now"]);
    expect(await sizes([closed])).toEqual(["Ei päiviä juuri nyt", "5 l, 25 €, ei päiviä juuri nyt"]);
    expect(await sizes([day("2027-08-05", 3)])).toEqual(["Täynnä", "5 l, 25 €, täynnä"]);
    // Room for the small size only.
    expect(await sizes([day("2027-08-05", 7)])).toEqual(["Täynnä", "Mustikka, 5 l, 25 €"]);
  });

  it("says that reservations are paused for a berry whose harvest is, and offers no way to reserve or wait (#1463)", async () => {
    for (const [locale, said] of [["fi", "Varaukset tauolla"], ["en", "Reservations paused"]] as const) {
      await open({ locale, products: [{ ...blue, dates: [], harvestPaused: true }], initialProductId: undefined, initialPackageId: undefined, idempotencyKey: crypto.randomUUID() });
      const list = document.querySelector(".sato-berry-list")!;
      expect(list.querySelector(".sato-choice small")!.textContent).toBe(said);
      expect([...list.querySelectorAll("button")].map((button) => button.disabled)).toEqual([true]);
    }
  });

  it("keeps what was typed with Back and Forward", async () => {
    await open();
    await toDetails();
    await type("customerName", "Aino");
    await browser(-1);
    expect(heading()).toBe(DAY);
    expect(button("to 5.8.").getAttribute("aria-pressed")).toBe("true");
    await browser(1);
    expect(heading()).toBe(DETAILS);
    expect(value("customerName")).toBe("Aino");
    await press("Takaisin");
    expect(heading()).toBe(DAY);
    // Nothing of the reservation is before this step, so Back is a link to the front page.
    expect([...document.querySelectorAll("a")].find((link) => link.textContent === "Takaisin")!.getAttribute("href")).toBe("/fi");
  });

  it("starts at the top after Back, not where the step was left, and keeps the place of a look at another page (#1371)", async () => {
    await open();
    await press("to 5.8.");
    scrolledTo = 886;
    await press("Jatka");
    expect(scrolledTo).toBe(0);
    await comeBackTo(886);
    expect([heading(), scrolledTo]).toEqual([DAY, 0]);
    expect(window.history.scrollRestoration).toBe("auto");
  });

  it("waits with its first note in the history until Next.js has written its own", async () => {
    // Next.js loads the page again for an entry without its own note, and everything typed would be gone.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    act(() => root.render(<Reservation setup={setup()} footer={null}><i /></Reservation>));
    expect(entries[0].state).toBeNull();
    vi.runAllTimers();
    vi.useRealTimers();
    expect(entries[0].state).toEqual({ reserveStep: "day", reserveDepth: 0 });
  });

  it("goes on from the same step when the page is drawn anew by Back or Forward", async () => {
    await open();
    await toDetails();
    await type("customerName", "Aino");
    await browser(-1);
    await act(async () => move(1));
    await open({ idempotencyKey: "key-2" });
    expect(heading()).toBe(DETAILS);
    expect(value("customerName")).toBe("Aino");
  });

  it("goes on from the same step in the other language, with the messages in it", async () => {
    await open();
    await toDetails();
    await type("mobile", "040");
    await act(async () => document.querySelector("form")!.requestSubmit());
    expect(text()).toContain("Kirjoita nimesi");
    expect(document.activeElement!.id).toBe("customerName");
    await type("customerName", "Aino");
    await type("notes", "Tulen illalla");
    keepStepForOtherLanguage();
    await open({ locale: "en", idempotencyKey: "key-2" });
    expect(heading()).toBe("Who is it for?");
    expect([value("customerName"), value("notes")]).toEqual(["Aino", "Tulen illalla"]);
    expect(text()).toContain("The number is too short");
    await press("Back");
    expect(heading()).toBe("Which day suits you?");
  });

  it("starts from the berry of a new link, but keeps who the customer is", async () => {
    await open();
    await toDetails();
    await type("customerName", "Aino");
    await open({ initialProductId: "lingon", initialPackageId: "lingon-10", idempotencyKey: "key-2" });
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Puolukka, 10 l");
    await press("Jatka");
    expect(value("customerName")).toBe("Aino");
  });
});

describe("changing the reservation", () => {
  it("asks only for the day again when another berry is not sold on it", async () => {
    await open();
    await press("ke 4.8.");
    await press("Jatka");
    await type("customerName", "Aino");
    await press("Vaihda marja tai koko");
    const other = [...document.querySelectorAll<HTMLButtonElement>(".sato-berry-list .sato-choice")][1];
    expect(other.textContent).toContain("Eri päivänä");
    await act(async () => other.click());
    await settle();
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Päivälle ke 4.8. ei ole tarpeeksi jäljellä");
    expect(entries[position].address).toBe("?product=lingon&package=lingon-10");
    await press("la 7.8.");
    expect(text()).not.toContain("ei ole tarpeeksi");
    await press("Jatka");
    expect(value("customerName")).toBe("Aino");
  });

  it("keeps the day and the number of buckets where they fit", async () => {
    await open();
    await press("2 ämpäriä");
    await toDetails();
    await press("Vaihda marja tai koko");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".sato-berry-list .sato-choice")][1].click());
    expect(heading()).toBe(DETAILS);
    expect(text()).toContain("Puolukka, 2 × 10 l ämpäri (20 l)");
    expect(text()).toContain("Vaihdettu");
    expect(nameOf(document.activeElement!)).toBe("Vaihda marja tai koko");
  });

  it("says so when the other berry has fewer buckets for one day", async () => {
    await open({ products: [blue, { ...lingon, dates: [day("2027-08-05", 20)] }] });
    await press("3 ämpäriä");
    await toDetails();
    await press("Vaihda marja tai koko");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".sato-berry-list .sato-choice")][1].click());
    expect(text()).toContain("Puolukka, 2 × 10 l ämpäri (20 l)");
    expect(text()).toContain("Vaihdettu. Muutimme määräksi 2.");
  });

  it("takes one of another size than 10 l", async () => {
    await open();
    await press("3 ämpäriä");
    await press("Vaihda marja tai koko");
    await press("Mustikka, 5 l");
    expect(text()).toContain("Mustikka, 5 l ämpäri, 25 €");
    expect(document.querySelector(".sato-buckets")).toBeNull();
    expect(text()).toContain("5 litran koko: yksi varausta kohti.");
  });

  it("reads a typed number as whole buckets, and never more than one day can take (#747)", async () => {
    await open();
    await press("ke 4.8.");
    await press("Enemmän");
    const field = document.querySelector<HTMLInputElement>(".sato-bucket-field input")!;
    expect(field.labels![0].textContent).toBe("Kirjoita määrä");
    const write = async (to: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, to); field.dispatchEvent(new Event("input", { bubbles: true })); }); return document.querySelector(".sato-bucket-total")!.textContent!.replaceAll("\u00a0", " "); };
    // 6 buckets did not fit on Wednesday.
    expect(text()).toContain("ei ole tarpeeksi jäljellä");
    expect(await write("12")).toBe("12 ämpäriä, 120 l564 €");
    expect(await write("2,5")).toContain("2 ämpäriä, 20 l");
    expect(await write("")).toContain("2 ämpäriä");
    expect(await write("-4")).toContain("2 ämpäriä");
    expect(await write("99")).toContain("12 ämpäriä");
    expect(field.value).toBe("12");
    expect(text()).toContain("Muutimme määräksi 12.");
  });

  it("shows a calendar from the eighth day, and says why a day is crossed out", async () => {
    const dates = [1, 2, 3, 4, 5, 6, 7].map((number) => day(`2027-08-0${number}`, number === 3 ? 4 : 40));
    await open({ products: [{ ...blue, dates }] });
    expect(document.querySelectorAll(".sato-day-buttons button")).toHaveLength(7);
    await open({ products: [{ ...blue, dates: [...dates, day("2027-09-01", 40)] }], idempotencyKey: "key-2" });
    expect(document.querySelector(".sato-day-buttons")).toBeNull();
    const few = button("tiistaina 3.8., vain 4 l jäljellä");
    expect(few.getAttribute("aria-disabled")).toBe("true");
    await act(async () => few.click());
    expect(text()).toContain("Tiistaina 3.8.: vain 4 l jäljellä.");
    expect(button("Valitse ensin päivä").disabled).toBe(true);
    await press("Seuraava kuukausi");
    await press("keskiviikkona 1.9.");
    expect(text()).toContain("Valittu: keskiviikkona 1.9.");
  });
});

describe("sending", () => {
  const fill = async () => { await toDetails(); await type("customerName", "Aino"); await type("mobile", "040 123 4567"); };
  const send = async () => { await act(async () => document.querySelector("form")!.requestSubmit()); await settle(); };

  it("sends once when the button is pressed twice, and shows the number", async () => {
    await open();
    await fill();
    await act(async () => { document.querySelector("form")!.requestSubmit(); document.querySelector("form")!.requestSubmit(); });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ productId: "blue", packageId: "blue-10", quantity: 1, fulfillmentDate: "2027-08-05", fulfillmentMethod: "PICKUP", mobile: "+358401234567", marketingConsent: false, idempotencyKey: "key-1" });
    expect(sent[0]).not.toHaveProperty("city");
    expect(heading()).toBe("Varauspyyntö on lähetetty");
    expect(document.querySelector(".sato-number")!.textContent).toBe("R-1234");
    expect(document.querySelector(".sato-own-page")).toBeNull();
    // The one payment sentence of Settings, and said once (#1198).
    expect(text().split("Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, kun noudat marjat tai kun tuomme ne sinulle.")).toHaveLength(2);
    // Back must not bring back a form that was already sent.
    await browser(-1);
    expect(heading()).toBe("Varauspyyntö on lähetetty");
  });

  it("gives the reservation's own page right under it, and says nothing about one without a link (#1220)", async () => {
    await open();
    await fill();
    answer = () => Response.json({ data: { ...receipt, linkPath: "/fi/order/0123456789abcdef0123456789abcdef" } }, { status: 201 });
    await send();
    const page = document.querySelector(".sato-receipt + .sato-own-page")!;
    expect(page.querySelector("h2")!.textContent).toBe("Varauksesi oma sivu");
    expect(page.querySelector("a")!.getAttribute("href")).toBe("/fi/order/0123456789abcdef0123456789abcdef");
    // The secret is in no address of the browser's history and in nothing that the page keeps.
    expect(JSON.stringify([entries, { ...localStorage }, { ...sessionStorage }])).not.toContain("0123456789abcdef");
  });

  it("shows the next reservation, not an empty page, for Back to the last step of an earlier one", async () => {
    await open();
    await fill();
    await send();
    const earlier = entries[position];
    await open({ initialProductId: "lingon", initialPackageId: "lingon-10", idempotencyKey: "key-2" });
    await act(async () => { entries = [earlier, ...entries.slice(1)]; position = 1; move(-1); });
    await settle();
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Puolukka, 10 l");
  });

  it("asks for the street only for a delivery", async () => {
    await open();
    await press("Kotiintoimitus");
    await fill();
    await send();
    expect(sent).toHaveLength(0);
    expect([...document.querySelectorAll(".sato-error")].map((error) => error.textContent)).toEqual(["Täytä tämä kenttä"]);
    expect(document.activeElement!.id).toBe("streetAddress");
    await type("streetAddress", "Katu 1");
    expect(document.querySelector(".sato-error")).toBeNull();
    await send();
    expect(sent[0]).toMatchObject({ fulfillmentMethod: "DELIVERY", streetAddress: "Katu 1", postalCode: "", city: "Pori" });
  });

  it("uses the same key when the first answer never came", async () => {
    answer = () => { throw new TypeError("Failed to fetch"); };
    await open();
    await fill();
    await send();
    expect(document.querySelector("[data-refusal]")!.textContent).toMatch(/^Emme saaneet vastausta.*sama varaus ei synny kahdesti/);
    expect(document.querySelector("form [type=submit]")!.textContent).toBe("Lähetä uudelleen");
    expect(document.activeElement).toBe(document.querySelector("[data-refusal]"));
    expect(value("customerName")).toBe("Aino");
    answer = () => Response.json({ data: receipt }, { status: 201 });
    await send();
    expect(sent.map(({ idempotencyKey }) => idempotencyKey)).toEqual(["key-1", "key-1"]);
  });

  it("offers the phone instead of another try while the shop is paused", async () => {
    answer = () => refused("SHOP_PAUSED", 409);
    await open();
    await fill();
    await send();
    expect(document.querySelector("[data-refusal]")!.textContent).toContain("Verkkovaraukset ovat tauolla");
    expect(document.querySelector('[data-refusal] a[href="tel:+358401234567"]')).not.toBeNull();
    expect(document.querySelector("form [type=submit]")).toBeNull();
  });

  const now = (...list: PublicProduct[]) => { products = () => Response.json({ data: { products: list } }); };
  const dayButton = (name: string) => { const found = button(name); return [nameOf(found), found.disabled] as const; };

  it.each([
    ["SOLD_OUT", { ...blue, dates: [blue.dates[0], { ...day("2027-08-05", 0), soldOut: true }, day("2027-08-09", 90)] }, "Päivä to 5.8. ehti täyttyä", "to 5.8.Täynnä"],
    ["CAPACITY_CHANGED", { ...blue, dates: [blue.dates[0], day("2027-08-05", 3), day("2027-08-09", 90)] }, "Päivä to 5.8. ehti täyttyä", "to 5.8.Vain 3 l"],
    // The shop can take a closed day away.
    ["DATE_CLOSED", { ...blue, dates: [blue.dates[0], day("2027-08-09", 90)] }, "Päivää to 5.8. ei voi enää varata", "to 5.8.Suljettu"],
    ["SAME_DAY_CUTOFF", { ...blue, dates: [blue.dates[0], { ...day("2027-08-05", 128), acceptsOrders: false }, day("2027-08-09", 90)] }, "Tämän päivän varaukset ovat sulkeutuneet", "to 5.8.Suljettu"],
  ])("asks only for the day again after %s, with the days as they are now (#922)", async (code, berry, title, closedDay) => {
    answer = () => refused(code, 409);
    now(berry, lingon);
    await open();
    await fill();
    await type("notes", "Tulen illalla");
    await send();
    expect(heading()).toBe(DAY);
    expect(document.querySelector('[role="alert"]')!.textContent!).toContain(title);
    expect(document.querySelector('[role="alert"]')!.textContent!).toContain("Nimesi ja numerosi ovat tallessa.");
    expect(document.activeElement).toBe(document.querySelector("h1"));
    expect(dayButton("to 5.8.")).toEqual([closedDay, true]);
    expect(button("Valitse ensin päivä").disabled).toBe(true);
    // A new day, and what the shop said stays until one is chosen.
    await press("2 ämpäriä");
    expect(text()).toContain(title);
    await press("ma 9.8.");
    expect(text()).not.toContain(title);
    answer = () => Response.json({ data: receipt }, { status: 201 });
    await press("Jatka");
    expect([value("customerName"), document.querySelector<HTMLTextAreaElement>("#notes")!.value]).toEqual(["Aino", "Tulen illalla"]);
    await send();
    expect(sent.at(-1)).toMatchObject({ fulfillmentDate: "2027-08-09", quantity: 2, idempotencyKey: "key-1" });
  });

  it.each([["DATE_CLOSED", "to 5.8.Suljettu"], ["SOLD_OUT", "to 5.8.Täynnä"]])("says the same after %s when the days cannot be read again", async (code, closedDay) => {
    answer = () => refused(code, 409);
    await open();
    await fill();
    await send();
    expect(document.querySelector('[role="alert"]')!.textContent).toContain("to 5.8.");
    expect(dayButton("to 5.8.")).toEqual([closedDay, true]);
    expect(dayButton("ke 4.8.")).toEqual(["ke 4.8.40 l jäljellä", false]);
  });

  describe("a size that changed since the page showed it (#1365, #1366)", () => {
    const only = (litres: number, euros: number, dates = blue.dates): PublicProduct => ({ ...blue, packages: [size("blue-10", litres, euros), size("blue-5", 5, 25)], dates });
    const KEPT = "Varausta ei ole vielä tehty, ja tietosi ovat tallessa.";
    const message = () => document.querySelector("[data-refusal]")!.textContent!.replaceAll("\u00a0", " ");
    const total = () => document.querySelector(".sato-total")!.textContent!.replaceAll("\u00a0", " ");
    const chosen = () => document.querySelector(".sato-chosen p")!.textContent!.replaceAll("\u00a0", " ");
    async function refuse(berry: PublicProduct, buckets = 1, code = "PACKAGE_CHANGED") {
      answer = () => refused(code, code === "PACKAGE_CHANGED" ? 409 : 422);
      now(berry, lingon);
      await open();
      if (buckets > 1) await press(`${buckets} ämpäriä`);
      await fill();
      await send();
    }

    it.each([
      ["a higher price", only(10, 50), 1, "Marjojen hinta on nyt 50 €Hinta oli 47 €, kun avasit sivun.", "Jos uusi hinta sopii, lähetä uudelleen.", "Mustikka, 10 l ämpäri", 5000, 10_000],
      ["a lower price of three buckets", only(10, 40), 3, "Marjojen hinta on nyt 120 €Hinta oli 141 €, kun avasit sivun.", "Jos uusi hinta sopii, lähetä uudelleen.", "Mustikka, 3 × 10 l ämpäri (30 l)", 12_000, 30_000],
      ["other litres", only(8, 47), 1, "Koko on nyt 8 lSe oli 10 l, kun avasit sivun. Hinta on sama, 47 €.", "Jos uusi koko sopii, lähetä uudelleen.", "Mustikka, 8 l ämpäri", 4700, 8000],
      ["both", only(8, 35), 1, "Koko on nyt 8 l ja hinta 35 €Koko oli 10 l ja hinta 47 €, kun avasit sivun.", "Jos tämä sopii, lähetä uudelleen.", "Mustikka, 8 l ämpäri", 3500, 8000],
    ])("shows %s, keeps the details, and sends again with the same key", async (_name, berry, buckets, words, suits, summary, cents, ml) => {
      await refuse(berry, buckets);
      expect(sent[0]).toMatchObject({ shownSubtotalCents: 4700 * buckets, shownVolumeMl: 10_000 * buckets });
      expect(heading()).toBe(DETAILS);
      expect(message()).toBe(`${words} ${KEPT} ${suits}`);
      expect(document.activeElement).toBe(document.querySelector("[data-refusal]"));
      expect([chosen(), total()]).toEqual([summary, `Yhteensä${cents / 100} €`]);
      expect(value("customerName")).toBe("Aino");
      expect(document.querySelector("form [type=submit]")!.textContent).toBe("Lähetä uudelleen");
      answer = () => Response.json({ data: receipt }, { status: 201 });
      await send();
      expect(sent[1]).toMatchObject({ idempotencyKey: "key-1", quantity: buckets, shownSubtotalCents: cents, shownVolumeMl: ml });
    });

    it("offers one of a size that is not 10 litres any more, after the server refused the number", async () => {
      await refuse(only(8, 47), 2, "INVALID_QUANTITY");
      expect(message()).toBe(`Koko on nyt 8 l ja hinta 47 €Valitsit 2 × 10 l, yhteensä 94 €. Tätä kokoa voi varata vain yhden. ${KEPT} Jos tämä sopii, lähetä uudelleen.`);
      await send();
      expect(sent[1]).toMatchObject({ quantity: 1, shownSubtotalCents: 4700, shownVolumeMl: 8000 });
    });

    it("asks for another day at once when the new litres do not fit the day", async () => {
      await refuse(only(12, 47, [day("2027-08-04", 40), day("2027-08-05", 11)]));
      expect(heading()).toBe(DAY);
      const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((item) => item.textContent!.replaceAll("\u00a0", " ")).filter(Boolean);
      expect(alerts()).toEqual(["Koko on nyt 12 lSe oli 10 l, kun avasit sivun. Hinta on sama, 47 €.", "Päivälle to 5.8. ei ole tarpeeksi jäljelläValitse toinen päivä. Kaikki muu on tallessa."]);
      await press("ke 4.8.");
      expect(alerts()).toEqual([]);
      await press("Jatka");
      expect(value("customerName")).toBe("Aino");
      expect(message()).toBe("");
    });

    it("also tells the new price when the day filled up", async () => {
      answer = () => refused("SOLD_OUT", 409);
      now(only(10, 50, [day("2027-08-04", 40), { ...day("2027-08-05", 0), soldOut: true }]));
      await open();
      await fill();
      await send();
      expect(heading()).toBe(DAY);
      expect(text()).toContain("Marjojen hinta on nyt 50 €Hinta oli 47 €, kun avasit sivun.");
      expect(text()).toContain("Päivä to 5.8. ehti täyttyä");
    });

    it("does not call fewer buckets another price", async () => {
      answer = () => refused("CAPACITY_CHANGED", 409);
      now({ ...blue, dates: [day("2027-08-04", 20), day("2027-08-05", 10)] });
      await open();
      await press("4 ämpäriä");
      await fill();
      await send();
      expect(text()).not.toContain("hinta on nyt");
    });

    it("asks for another berry when the size is gone, and forgets the change when another size is chosen", async () => {
      await refuse({ ...blue, packages: [size("blue-5", 5, 25)] });
      expect(heading()).toBe("Mitä haluat varata?");
      expect(text()).toContain("Tätä marjaa tai kokoa ei voi enää varata");
      expect(text()).not.toContain("on nyt");
    });

    it("says only that it was not sent when the berries cannot be read, and tries again", async () => {
      await refuse(only(10, 50));
      products = () => { throw new TypeError("Failed to fetch"); };
      await send();
      expect(message()).toContain("Varausta ei voitu lähettää");
      now(only(10, 55), lingon);
      await send();
      expect(message()).toContain("Marjojen hinta on nyt 55 €Hinta oli 50 €");
    });

    it("confirms the litres of the saved order", async () => {
      answer = () => Response.json({ data: { ...receipt, volumeMl: 8000 } }, { status: 201 });
      await open();
      await fill();
      await send();
      expect(document.querySelector(".sato-receipt-line")!.textContent!.replaceAll("\u00a0", " ")).toContain("Mustikka, 8 l ämpäri");
    });
  });

  it("keeps the new days when Back and Forward draw the page anew", async () => {
    answer = () => refused("DATE_CLOSED", 409);
    now({ ...blue, dates: [day("2027-08-09", 90)] });
    await open();
    await fill();
    await send();
    await act(async () => root.render(null));
    await open();
    expect(document.querySelector(".sato-day-buttons")!.textContent!.replaceAll("\u00a0", " ")).toBe("to 5.8.Suljettuma 9.8.90 l jäljellä");
  });

  it("lowers the number when no day has room for it any more, and says so", async () => {
    answer = () => refused("CAPACITY_CHANGED", 409);
    now({ ...blue, dates: [day("2027-08-04", 20), day("2027-08-05", 10)] });
    await open();
    await press("4 ämpäriä");
    await fill();
    await send();
    expect(text()).toContain("Muutimme määräksi 2.");
    expect(dayButton("ke 4.8.")[1]).toBe(false);
  });

  it("asks for another berry when this one is not on sale any more", async () => {
    answer = () => refused("NOT_AVAILABLE", 404);
    now(lingon);
    await open();
    await fill();
    await send();
    expect(heading()).toBe("Mitä haluat varata?");
    expect(text()).toContain("Tätä marjaa tai kokoa ei voi enää varata");
    expect(text()).not.toContain("Mustikka");
    await press("10 l ämpäri");
    expect(heading()).toBe(DAY);
    expect(text()).not.toContain("ei voi enää varata");
    await toDetails();
    expect(value("customerName")).toBe("Aino");
  });

  it("says that a berry has no free days left", async () => {
    answer = () => refused("DATE_CLOSED", 409);
    now({ ...blue, dates: [] });
    await open();
    await fill();
    await send();
    expect(text()).toContain("Vapaita päiviä ei ole juuri nyt.");
    expect(text()).not.toContain("0 ämpäriä");
    expect(button("Vaihda marja tai koko")).toBeTruthy();
  });

  it("asks to call before another try when the shop may have the reservation, and a new one gets a new key", async () => {
    answer = () => refused("IDEMPOTENCY_CONFLICT", 409);
    await open();
    await fill();
    await send();
    const message = () => document.querySelector("[data-refusal]")!;
    expect(message().textContent).toContain("Olemme ehkä jo saaneet varauksesi");
    expect([...message().querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Soita +358 40 123 4567", "tel:+358401234567"], ["Lähetä viesti", "sms:+358401234567"]]);
    expect(document.querySelector("form [type=submit]")).toBeNull();
    // Another day does not make it a new reservation, also not with Enter in a field.
    await press("Vaihda päivä");
    await press("ke 4.8.");
    await press("Jatka");
    expect(message().textContent).toContain("Olemme ehkä jo saaneet varauksesi");
    await send();
    expect(sent).toHaveLength(1);
    // Leaving the page and coming back to the same load of it does not make the key free.
    await act(async () => root.render(null));
    await open();
    await toDetails();
    expect(message().textContent).toContain("Olemme ehkä jo saaneet varauksesi");
    await act(async () => root.render(null));
    await open({ idempotencyKey: "key-2" });
    await toDetails();
    answer = () => Response.json({ data: receipt }, { status: 201 });
    await send();
    expect(sent.at(-1)!.idempotencyKey).toBe("key-2");
  });

  it("stays where the customer went while it was being sent", async () => {
    let arrive: (response: Response) => void = () => {};
    answer = () => new Promise<Response>((resolve) => { arrive = resolve; });
    await open();
    await fill();
    await act(async () => document.querySelector("form")!.requestSubmit());
    await browser(-1);
    const back = vi.mocked(window.history.back).mock.calls.length;
    await act(async () => arrive(refused("SOLD_OUT", 409)));
    await settle();
    expect(vi.mocked(window.history.back).mock.calls.length).toBe(back);
    expect(heading()).toBe(DAY);
    expect(text()).toContain("ehti täyttyä");
  });

  it.each([
    ["invalid-selection", {}, "Linkin tuotetta ei löytynyt"],
    ["invalid-package", { initialProductId: "blue" }, "Linkin kokoa ei löytynyt"],
    ["sold-out", {}, "Tätä marjaa tai kokoa ei voi nyt varata"],
  ] as const)("says what was wrong with a link (%s) until a day is chosen", async (notice, chosen, title) => {
    const props = setup({ initialProductId: undefined, initialPackageId: undefined, ...chosen });
    await act(async () => root.render(<Reservation key="link" setup={props} notice={notice} footer={null}><i /></Reservation>));
    await settle();
    expect(document.querySelector('[role="status"]')!.textContent).toContain(title);
    if (!("initialProductId" in chosen)) await press("10 l ämpäri");
    await press("to 5.8.");
    expect(text()).not.toContain(title);
  });

  it("says that it was not sent when the server names a field that is not on the page", async () => {
    answer = () => Response.json({ code: "VALIDATION_ERROR", fieldErrors: { fulfillmentDate: "INVALID" } }, { status: 422 });
    await open();
    await fill();
    await send();
    expect(document.querySelector("[data-refusal]")!.textContent).not.toBe("");
  });

  it("puts what the server says about a field on the field", async () => {
    answer = () => refused("VALIDATION_ERROR", 422, { email: "Invalid" });
    await open();
    await fill();
    await send();
    expect(document.querySelector("#email-error")!.textContent).toBe("Tarkista sähköpostiosoite");
    expect(document.activeElement!.id).toBe("email");
  });

  it("starts the next reservation with the same person, and without the message or the permission", async () => {
    await open();
    await fill();
    await type("notes", "Tulen illalla");
    await act(async () => document.querySelector<HTMLInputElement>('[name="marketingConsent"]')!.click());
    await send();
    expect(sent[0].marketingConsent).toBe(true);
    await open({ idempotencyKey: "key-2" });
    await toDetails();
    expect([value("customerName"), value("notes")]).toEqual(["Aino", ""]);
    expect(document.querySelector<HTMLInputElement>('[name="marketingConsent"]')!.checked).toBe(false);
    await send();
    expect(sent[1].idempotencyKey).toBe("key-2");
  });
});

describe("the waiting list of a full day (#1196)", () => {
  const received = () => Response.json({ data: { received: true } }, { status: 201 });
  const closedByStaff = { ...day("2027-08-07", 30), acceptsOrders: false };
  const withClosed: PublicProduct = { ...blue, dates: [...blue.dates, closedByStaff] };
  const dayButton = (name: string) => [...document.querySelectorAll(".sato-day-buttons button")].find((item) => item.textContent!.startsWith(name))!;
  const toForm = async () => { await open({ waitingList: true }); await press("pe 6.8."); await press("Ilmoita minulle, jos perjantai 6.8. vapautuu"); };
  const fill = async () => { await type("customerName", "Kaisa Esimerkki"); await type("mobile", "040 555 0101"); };
  const sendWish = async () => { await act(async () => document.querySelector("form")!.requestSubmit()); await settle(); };
  beforeEach(() => { answer = received; });

  it("offers nothing while it is off: a full day stays as it was", async () => {
    await open();
    expect(dayButton("pe 6.8.").hasAttribute("disabled")).toBe(true);
    expect(text()).not.toContain("Ilmoita minulle");
  });

  it("opens under the days when a full day is pressed, keeps the chosen day, and never offers a closed day", async () => {
    await open({ waitingList: true, products: [withClosed, lingon] });
    await press("to 5.8.");
    const full = dayButton("pe 6.8.");
    // It does something when pressed, so a screen reader must not hear it as unavailable; its text says why.
    expect([full.hasAttribute("disabled"), full.getAttribute("aria-disabled"), nameOf(full)]).toEqual([false, null, "pe 6.8.Vain 8 l"]);
    await press("pe 6.8.");
    expect(text()).toContain("Perjantai 6.8.: vain 8 l jäljellä");
    expect(text()).toContain("Muut vapaat päivät näet yllä.");
    expect(dayButton("to 5.8.").getAttribute("aria-pressed")).toBe("true");
    expect(dayButton("pe 6.8.").getAttribute("aria-expanded")).toBe("true");
    expect([dayButton("la 7.8.").hasAttribute("disabled"), nameOf(dayButton("la 7.8."))]).toEqual([true, "la 7.8.Suljettu"]);
  });

  it("asks a name and a number with the reservation's messages, sends the wish, and tells everybody about the limit of 5 days", async () => {
    await toForm();
    expect(heading()).toBe("Lähetämme viestin, jos perjantai 6.8. vapautuu");
    expect(text()).toContain("Tämä ei ole vielä varaus");
    await sendWish();
    expect(sent).toEqual([]);
    expect([...document.querySelectorAll('[aria-invalid="true"]')].map((field) => field.id)).toEqual(["customerName", "mobile"]);
    await type("customerName", "Kaisa Esimerkki");
    await type("mobile", "040");
    await sendWish();
    expect(sent).toEqual([]);
    expect(document.querySelector("#mobile-error")!.textContent).toMatch(/lyhyt/i);
    await type("mobile", "040 555 0101");
    await sendWish();
    expect(sent).toEqual([{ productId: "blue", packageId: "blue-10", quantity: 1, fulfillmentDate: "2027-08-06", name: "Kaisa Esimerkki", phone: "+358405550101", language: "fi", shownVolumeMl: 10_000, idempotencyKey: expect.any(String) }]);
    expect(heading()).toBe("Pyyntösi on lähetetty");
    expect(text()).toContain("Yhdellä numerolla voi olla enintään viisi jonopaikkaa kerrallaan.");
    expect(text()).toContain("Odotat. Mitään ei ole vielä varattu.");
    await press("Varaa toinen päivä");
    expect(heading()).toBe(DAY);
  });

  it("shows the size as it is now before it saves a wish for it (#1369)", async () => {
    await toForm();
    await fill();
    answer = () => refused("PACKAGE_CHANGED", 409);
    products = () => Response.json({ data: { products: [{ ...blue, packages: [size("blue-10", 8, 47), size("blue-5", 5, 25)] }, lingon] } });
    await sendWish();
    const note = document.querySelector("[data-refusal]")!;
    expect(note.textContent!.replaceAll("\u00a0", " ")).toBe("Koko on nyt 8 lSe oli 10 l, kun avasit sivun. Hinta on sama, 47 €. Varausta ei ole vielä tehty, ja tietosi ovat tallessa. Jos uusi koko sopii, lähetä uudelleen.");
    expect(document.activeElement).toBe(note);
    expect(document.querySelector(".sato-wish")!.textContent!.replaceAll("\u00a0", " ")).toContain("8 l");
    expect([value("customerName"), value("mobile")]).toEqual(["Kaisa Esimerkki", "040 555 0101"]);
    answer = received;
    await press("Lähetä uudelleen");
    expect(sent.map(({ shownVolumeMl }) => shownVolumeMl)).toEqual([10_000, 8000]);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(heading()).toBe("Pyyntösi on lähetetty");
  });

  it("keeps what was typed when the connection is lost or the connection sent too many, and sends again with the same key", async () => {
    await toForm();
    await fill();
    answer = () => { throw new TypeError("Failed to fetch"); };
    await sendWish();
    expect(text()).toContain("Emme saaneet vastausta");
    answer = () => refused("TOO_MANY_REQUESTS", 429);
    await press("Lähetä uudelleen");
    expect(text()).toContain("Yhteydestäsi tuli lyhyessä ajassa liian monta lähetystä.");
    expect(document.activeElement?.hasAttribute("data-refusal")).toBe(true);
    expect([value("customerName"), value("mobile")]).toEqual(["Kaisa Esimerkki", "040 555 0101"]);
    expect(sent[1].idempotencyKey).toBe(sent[0].idempotencyKey);
  });

  it("sends a corrected wish with a new key, so the shop never answers it with the first one", async () => {
    await toForm();
    await fill();
    answer = () => { throw new TypeError("Failed to fetch"); };
    await sendWish();
    await type("mobile", "040 555 0202");
    answer = received;
    await press("Lähetä uudelleen");
    expect(sent.map(({ phone }) => phone)).toEqual(["+358405550101", "+358405550202"]);
    expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
    expect(text()).toContain("Numeroon +358 40 555 0202");
    // Another wish from the same form after sending is a new one too, even when it says the same.
    await press("Varaa toinen päivä");
    await press("pe 6.8.");
    await press("Ilmoita minulle, jos perjantai 6.8. vapautuu");
    await sendWish();
    expect(new Set(sent.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(3);
  });

  it("in the calendar, says no reason for a pressed day that has room again for what is chosen now", async () => {
    const many = ["2027-08-02", "2027-08-03", "2027-08-04", "2027-08-05", "2027-08-09", "2027-08-10", "2027-08-11"].map((date) => day(date, 40));
    await open({ waitingList: true, products: [{ ...blue, dates: [...many, day("2027-08-06", 12)] }, lingon] });
    await press("2 ämpäriä");
    await press("perjantaina 6.8., vain 12 l jäljellä");
    expect(text()).toContain("Perjantai 6.8.: vain 12 l jäljellä");
    await press("1 ämpäri");
    expect(text()).not.toContain("tälle päivälle ei voi varata");
    expect(text()).not.toContain("Ilmoita minulle");
    expect(nameOf(button("perjantaina 6.8."))).toBe("perjantaina 6.8., 12 l jäljellä");
  });

  it("closes the offer when the day has room for what is chosen now", async () => {
    await open({ waitingList: true, products: [{ ...blue, dates: [day("2027-08-04", 40), day("2027-08-06", 12)] }, lingon] });
    await press("2 ämpäriä");
    await press("pe 6.8.");
    expect(text()).toContain("Perjantai 6.8.: vain 12 l jäljellä");
    await press("1 ämpäri");
    expect(text()).not.toContain("Ilmoita minulle");
    expect(dayButton("pe 6.8.").hasAttribute("aria-expanded")).toBe(false);
    expect(nameOf(dayButton("pe 6.8."))).toBe("pe 6.8.12 l jäljellä");
  });

  it("goes back to the day, chosen, when it has room again, with the name and number kept", async () => {
    await toForm();
    await fill();
    answer = () => refused("DAY_HAS_ROOM", 409);
    products = () => Response.json({ data: { products: [{ ...blue, dates: [day("2027-08-04", 40), day("2027-08-06", 20)] }, lingon] } });
    await sendWish();
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Hyvä uutinen: perjantai 6.8. vapautui");
    expect(dayButton("pe 6.8.").getAttribute("aria-pressed")).toBe("true");
    await press("Jatka");
    expect([value("customerName"), value("mobile")]).toEqual(["Kaisa Esimerkki", "040 555 0101"]);
  });

  it("opens the form of a day from a link such as the chat's, keeps a name and number given before, and Back goes to the days (#1200)", async () => {
    await open();
    await toDetails();
    await type("customerName", "Kaisa Esimerkki");
    await type("mobile", "040 555 0101");
    await act(async () => document.querySelector("form")!.requestSubmit());
    await settle();
    expect(heading()).toBe("Varauspyyntö on lähetetty");
    answer = received;
    await open({ waitingList: true, idempotencyKey: "key-2", waitFor: { productId: "blue", packageId: "blue-10", date: "2027-08-06" } });
    expect(heading()).toBe("Lähetämme viestin, jos perjantai 6.8. vapautuu");
    expect([value("customerName"), value("mobile")]).toEqual(["Kaisa Esimerkki", "040 555 0101"]);
    await sendWish();
    expect(sent.at(-1)).toMatchObject({ productId: "blue", packageId: "blue-10", quantity: 1, fulfillmentDate: "2027-08-06", name: "Kaisa Esimerkki" });
    expect(heading()).toBe("Pyyntösi on lähetetty");

    await open({ waitingList: true, idempotencyKey: "key-3", waitFor: { productId: "blue", packageId: "blue-10", date: "2027-08-06" } });
    await press("Takaisin");
    expect(heading()).toBe(DAY);
  });

  it("asks how many buckets when no day takes even one, and opens a full berry's days from its link", async () => {
    const full: PublicProduct = { ...blue, dates: [day("2027-08-04", 0), { ...day("2027-08-05", 0), soldOut: true }] };
    await open({ waitingList: true, products: [full, lingon], initialProductId: "", initialPackageId: undefined, waitFor: { productId: "blue", packageId: "blue-10" } });
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Kaikki päivät ovat täynnä. Paina päivää, niin voit jättää numerosi.");
    await press("to 5.8.");
    expect(text()).toContain("Jos joku peruu, voimme lähettää sinulle viestin.");
    expect(text()).not.toContain("Muut vapaat päivät");
    await press("Ilmoita minulle, jos torstai 5.8. vapautuu");
    expect(text()).toContain("Kuinka monta ämpäriä?");
    await press("Lisää");
    await press("Lisää");
    await fill();
    await sendWish();
    expect(sent[0]).toMatchObject({ packageId: "blue-10", quantity: 3, fulfillmentDate: "2027-08-05" });
  });
});

describe("any new day of a berry with no free day (#1209)", () => {
  const WINDOW = "harvest:late";
  const soon: PublicProduct = { ...lingon, dates: [], newDays: { window: WINDOW, coming: true } };
  const full: PublicProduct = { ...blue, dates: [{ ...day("2027-08-05", 0), soldOut: true }], newDays: { window: "harvest:now", coming: false } };
  const fill = async () => { await type("customerName", "Kaisa Esimerkki"); await type("mobile", "040 555 0101"); };
  const sendWish = async () => { await act(async () => document.querySelector("form")!.requestSubmit()); await settle(); };
  const list = { waitingList: true, initialProductId: undefined, initialPackageId: undefined };
  const fromLink = { ...list, initialProductId: "", waitFor: { productId: "lingon", packageId: "lingon-10", newDays: true } };
  const buttons = () => [...document.querySelectorAll(".sato-berry-list button")].map((item) => item.textContent!).filter((name) => name.includes("Ilmoita"));
  beforeEach(() => { answer = () => Response.json({ data: { received: true } }, { status: 201 }); });

  it("offers it in the list of berries, before the day that can free up, and never while a size fits or the list is off", async () => {
    await open({ ...list, products: [full, soon] });
    expect(buttons()).toEqual(["Mustikka: Ilmoita minulle, kun uusia päiviä tulee", "Mustikka: Ilmoita minulle, kun päivä vapautuu", "Puolukka: Ilmoita minulle, kun sato alkaa"]);
    // 5 l fits, so the 10 l bucket can wait for a day only.
    await open({ ...list, idempotencyKey: "key-2", products: [{ ...full, dates: [day("2027-08-05", 5)] }] });
    expect(buttons()).toEqual(["Mustikka: Ilmoita minulle, kun päivä vapautuu"]);
    await open({ ...list, waitingList: false, idempotencyKey: "key-3", products: [full, soon] });
    expect(buttons()).toEqual([]);
  });

  it("sends the wish without a day for the harvest shown, promises nothing, and Back returns to the berries", async () => {
    await open({ ...list, products: [full, soon] });
    await press("Puolukka: Ilmoita minulle, kun sato alkaa");
    expect(heading()).toBe("Ilmoita minulle, kun sato alkaa");
    expect(text()).toContain("Mikä tahansa uusi päivä");
    expect(text()).toContain("Jos marjoja riittää sinulle, voimme ehdottaa päivää.");
    expect(text()).toContain("kun tämän marjan kausi päättyy");
    expect(text()).toContain("Myös pyyntö ilman päivää vie yhden paikan.");
    expect(entries[position].address).toContain("&wait=new");
    await browser(-1);
    expect(buttons()).toHaveLength(3);
    await press("Puolukka: Ilmoita minulle, kun sato alkaa");
    await fill();
    await press("Lisää");
    await sendWish();
    expect(sent).toEqual([expect.objectContaining({ productId: "lingon", packageId: "lingon-10", quantity: 2, fulfillmentDate: null, waitWindow: WINDOW, phone: "+358405550101" })]);
    expect(heading()).toBe("Pyyntösi on lähetetty");
    expect(text()).toContain("Mikä tahansa uusi päivä");
    expect(text()).not.toContain("Jos emme ota yhteyttä");
    expect(document.querySelector('a[href="/fi#catalog"]')!.textContent).toBe("Katso muita marjoja");
    await browser(-1);
    expect(heading()).not.toBe("Pyyntösi on lähetetty");
  });

  it("opens from a link, and shows the free days with the sizes when some appeared, with everything typed kept", async () => {
    await open({ ...fromLink, products: [full, soon] });
    expect(heading()).toBe("Ilmoita minulle, kun sato alkaa");
    await fill();
    answer = () => refused("DAY_HAS_ROOM", 409);
    // Only the 5 l bucket fits, so the sizes are open.
    const five = { ...lingon.packages[0], id: "lingon-5", label: "5 l", volumeMl: 5000, priceCents: 2000 };
    products = () => Response.json({ data: { products: [full, { ...lingon, packages: [...lingon.packages, five], dates: [day("2027-08-05", 5)] }] } });
    await sendWish();
    expect(heading()).toBe(DAY);
    expect(text()).toContain("Hyvä uutinen: vapaita päiviä on nyt");
    expect(document.querySelector(".sato-berry-list")).not.toBeNull();
    await press("to 5.8.");
    await press("Jatka");
    expect([value("customerName"), value("mobile")]).toEqual(["Kaisa Esimerkki", "040 555 0101"]);
  });

  it("refuses another harvest than the one shown, keeps what was typed, and offers the new one only from the berries", async () => {
    await open({ ...fromLink, products: [full, soon] });
    await fill();
    answer = () => refused("DATE_CLOSED", 409);
    products = () => Response.json({ data: { products: [{ ...soon, newDays: { window: "harvest:next", coming: true } }] } });
    await sendWish();
    expect(text()).toContain("Jonoon ei voi liittyä juuri nyt");
    expect(value("customerName")).toBe("Kaisa Esimerkki");
    expect([...document.querySelectorAll("form button[type=submit]")]).toEqual([]);
    expect(sent).toHaveLength(1);
  });
});
