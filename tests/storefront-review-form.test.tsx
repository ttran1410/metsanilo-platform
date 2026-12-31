// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WriteReview } from "@/app/[locale]/_looks/sato/write-review";
import { forgetReviewForTests } from "@/app/[locale]/_shop/review-form";

let root: Root;
let sent: Array<Record<string, unknown>>;
let answer: () => Promise<Response>;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  answer = async () => Response.json({ data: { id: "r", status: "PENDING" } }, { status: 201 });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_address, init) => { sent.push(JSON.parse(String(init!.body))); return answer(); });
  window.scrollTo = () => undefined;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<WriteReview locale="fi" country="FI" />));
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
const wrong = () => [...document.querySelectorAll(".sato-error")].map(({ textContent }) => textContent);
const complete = async () => { await press(document.querySelector<HTMLElement>('[value="4"]')!); await type("text", "Hyviä ja puhtaita marjoja."); await type("name", "Aino E."); };

it("chooses no rating, says every mistake at its field and goes to the first", async () => {
  expect(document.querySelector("input:checked")).toBeNull();
  await send();
  expect(wrong()).toEqual(["Valitse yksi vaihtoehto.", "Kirjoita vähintään 10 merkkiä.", "Kirjoita nimi tai valitse ”Julkaise ilman nimeä”."]);
  expect(document.activeElement!.getAttribute("name")).toBe("rating");
  expect(document.getElementById(field("text").getAttribute("aria-describedby")!)!.textContent).toBe("Kirjoita vähintään 10 merkkiä.");
  expect(sent).toEqual([]);

  await press(document.querySelector<HTMLElement>('[value="2"]')!);
  await send();
  expect(document.activeElement!.getAttribute("name")).toBe("text");
});

it("sends a complete review with an empty last field, and asks for no permission of its own", async () => {
  await complete();
  expect([...document.querySelectorAll("[type=checkbox]")].map((box) => box.getAttribute("name"))).toEqual(["withoutName"]);
  expect(document.getElementById(document.querySelector("[type=submit]")!.getAttribute("aria-describedby")!)!.textContent).toContain("annat luvan julkaista sen");
  await send();
  expect(sent).toEqual([{ rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", locale: "fi", displayName: "Aino E.", publicationAcknowledgement: true }]);
});

it("puts a fixed name in the place of the field, and gives the typed name back", async () => {
  await complete();
  await press(field("withoutName"));
  expect(field("name")).toBeNull();
  expect(document.querySelector("[aria-live=polite]")!.textContent).toContain("Anonyymi asiakas");
  await press(field("withoutName"));
  expect(field("name").value).toBe("Aino E.");
  await press(field("withoutName"));
  await send();
  expect(sent).toEqual([expect.objectContaining({ isAnonymous: true })]);
  expect(sent[0]).not.toHaveProperty("displayName");
});

it("stops only at a contact that is written wrong, and sends an unknown one like any other", async () => {
  await complete();
  await type("contact", "040 555");
  await send();
  expect(wrong()).toEqual([expect.stringMatching(/liian lyhyt.*Voit myös jättää kentän tyhjäksi\.$/)]);
  expect(document.activeElement).toBe(field("contact"));
  await type("contact", "040 555 0199");
  expect(wrong()).toEqual([]);
  await send();
  expect(sent).toEqual([expect.objectContaining({ contact: "+358405550199" })]);
  // Whatever the shop answers, the page says the same.
  expect(document.querySelector("main")!.textContent).toBe("Kiitos arvostelustaLuemme sen ensin ja julkaisemme sen sitten.Takaisin etusivulle");
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

it.each([["no answer", async () => { throw new TypeError("Failed to fetch"); }], ["a refusal", async () => Response.json({ code: "INTERNAL_ERROR" }, { status: 500 })]])("keeps everything after %s, and sends again", async (_name, failing) => {
  const working = answer;
  answer = failing;
  await complete();
  await type("contact", "aino@example.fi");
  await send();
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Arvostelua ei voitu lähettää");
  expect([field("text").value, field("name").value, field("contact").value, field("rating").form!.querySelector<HTMLInputElement>("input:checked")!.value]).toEqual(["Hyviä ja puhtaita marjoja.", "Aino E.", "aino@example.fi", "4"]);
  answer = working;
  await send();
  expect(sent).toHaveLength(2);
  expect(document.querySelector("h1")!.textContent).toBe("Kiitos arvostelusta");
});

it("sends one review when the button is pressed twice", async () => {
  let arrive = () => {};
  answer = () => new Promise((resolve) => { arrive = () => resolve(Response.json({ data: {} }, { status: 201 })); });
  await complete();
  await send();
  await send();
  expect(sent).toHaveLength(1);
  await act(async () => arrive());
});

it("keeps what was typed for the page in the other language, until it is sent", async () => {
  const openAgain = (locale: "fi" | "en") => act(async () => root.render(<WriteReview key={crypto.randomUUID()} locale={locale} country="FI" />));
  await complete();
  await type("contact", "040 555 0199");
  await openAgain("en");
  expect(document.querySelector("h1")!.textContent).toBe("Write a review");
  expect([field("text").value, field("name").value, field("contact").value, document.querySelector<HTMLInputElement>("input:checked")!.value]).toEqual(["Hyviä ja puhtaita marjoja.", "Aino E.", "040 555 0199", "4"]);
  await send();
  await openAgain("fi");
  expect(document.querySelector("input:checked")).toBeNull();
  expect([field("text").value, field("name").value, field("contact").value]).toEqual(["", "", ""]);
});
