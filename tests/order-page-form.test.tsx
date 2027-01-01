// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sato } from "@/app/[locale]/_looks/sato";
import { WriteReview } from "@/app/[locale]/_looks/sato/write-review";
import { OrderPage } from "@/app/[locale]/_shop/order-page";
import { forgetReviewForTests } from "@/app/[locale]/_shop/review-form";

/** The review form on the page of an order (#1218), as the customer uses it. */
const TOKEN = "0123456789abcdef0123456789abcdef";
let root: Root;
let sent: Array<Record<string, unknown>>;
let answer: () => Promise<Response>;
const refuse = (status: number, code: string) => async () => Response.json({ code }, { status });

const shop = { contactPhone: "+358405550123", contactEmail: "", logoUrl: null, storefrontLook: "sato", storefrontTheme: "forest-harvest", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: false, chatEnabled: false };
const page = (locale: "fi" | "en" = "fi", linkToken = TOKEN, shortName = "Päivi M.") => <OrderPage key={`${locale}${linkToken}`} locale={locale} shop={shop} today="2027-08-15" country="FI" linkToken={linkToken} paymentMethods={[]} canReserve seasonOver={false} parts={sato.order.parts} order={{
  state: "OPEN", stage: "HANDED_OVER", review: "FORM", firstName: "Päivi", shortName, publicReference: "R-EE57FDC16A", productName: { fi: "Mustikka", en: "Blueberry" }, quantity: 1, volumeMl: 10000, fulfillmentDate: "2027-08-12", fulfillmentMethod: "PICKUP", handedOverOn: "2027-08-12", coming: null,
}} />;
const show = (element: ReturnType<typeof page>) => act(async () => root.render(element));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  answer = async () => Response.json({ data: { id: "r", status: "PENDING" } }, { status: 201 });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_address, init) => { sent.push(JSON.parse(String(init!.body))); return answer(); });
  window.scrollTo = () => undefined;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await show(page());
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  forgetReviewForTests();
  vi.restoreAllMocks();
});

const field = <Type extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<Type>(`[name="${name}"]`)!;
const type = (name: string, text: string) => act(async () => {
  const input = field(name);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (element: HTMLElement) => act(async () => element.click());
const send = () => press(document.querySelector<HTMLElement>("[type=submit]")!);
const title = () => document.querySelector("h1")!;
const complete = async () => { await press(document.querySelector<HTMLElement>('[value="4"]')!); await type("text", "Hyviä ja puhtaita marjoja."); };

it("tells every mistake at its field, goes to the first, and leaves the focus alone when the page opens", async () => {
  expect(document.activeElement).toBe(document.body);
  await type("name", "");
  await send();
  expect([...document.querySelectorAll(".sato-error")].map(({ textContent }) => textContent)).toEqual(["Valitse yksi vaihtoehto.", "Kirjoita vähintään 10 merkkiä.", "Kirjoita nimi tai valitse ”Julkaise ilman nimeä”."]);
  expect(document.activeElement!.getAttribute("name")).toBe("rating");
  expect(sent).toEqual([]);
});

it("sends the review with the link, without a contact, and thanks", async () => {
  await complete();
  await send();
  expect(sent).toEqual([{ linkToken: TOKEN, rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", displayName: "Päivi M.", publicationAcknowledgement: true, locale: "fi" }]);
  expect(title().textContent).toBe("Kiitos arvostelusta!");
  expect(document.activeElement).toBe(title());
  expect(document.querySelector("form")).toBeNull();
  expect(document.body.textContent).toContain("R-EE57FDC16A");
});

it("sends no name when the customer wants none", async () => {
  await complete();
  await press(field("withoutName"));
  expect(document.querySelector("[aria-live=polite]")!.textContent).toContain("Anonyymi asiakas");
  await send();
  expect(sent).toEqual([expect.objectContaining({ isAnonymous: true, linkToken: TOKEN })]);
  expect(sent[0]).not.toHaveProperty("displayName");
});

it.each([
  ["ORDER_LINK_REVIEW_SENT", 409, "Kiitos arvostelusta!"], ["ORDER_LINK_ENDED", 410, "Linkki on vanhentunut"], ["ORDER_LINK_NOT_FOUND", 404, "Linkki ei toimi"], ["REVIEWS_HIDDEN", 409, "Kiitos, Päivi!"], ["ORDER_NOT_HANDED_OVER", 409, "Kiitos, Päivi!"],
])("after %s shows how it is now", async (code, status, heading) => {
  answer = refuse(status, code);
  await complete();
  await send();
  expect(title().textContent).toBe(heading);
  expect(document.activeElement).toBe(title());
  expect(document.querySelector("form")).toBeNull();
  expect(document.querySelector('a[href="tel:+358405550123"]')).not.toBeNull();
});

it.each([
  ["no answer", async () => { throw new TypeError("Failed to fetch"); }], ["an error", refuse(500, "INTERNAL_ERROR")], ["too many reviews", refuse(429, "TOO_MANY_REQUESTS")], ["a refused field", refuse(422, "VALIDATION_ERROR")],
  ["an answer that is not ours", async () => new Response("<html>", { status: 502 })], ["a strange code", refuse(400, "constructor")],
])("keeps what was typed after %s, and a second try works", async (_name, failing) => {
  const working = answer;
  answer = failing;
  await complete();
  await type("name", "Päivi");
  await send();
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Arvostelua ei voitu lähettää");
  expect([field("text").value, field("name").value]).toEqual(["Hyviä ja puhtaita marjoja.", "Päivi"]);
  answer = working;
  await send();
  expect(title().textContent).toBe("Kiitos arvostelusta!");
});

it("keeps what was typed for the other language, and never mixes two orders or the shop's own form", async () => {
  await complete();
  await show(page("en"));
  expect([field("text").value, field("name").value]).toEqual(["Hyviä ja puhtaita marjoja.", "Päivi M."]);
  await show(page("fi", "f".repeat(32), "Riitta A."));
  expect([field("text").value, field("name").value]).toEqual(["", "Riitta A."]);
  await act(async () => root.render(<WriteReview locale="fi" country="FI" />));
  expect([field("text").value, field("name").value, document.querySelector("input:checked")]).toEqual(["", "", null]);
  await show(page());
  expect(field("text").value).toBe("Hyviä ja puhtaita marjoja.");
  await send();
  await show(page("en"));
  expect(field("text").value).toBe("");
});
