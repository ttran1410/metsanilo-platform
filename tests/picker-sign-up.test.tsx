// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PickerSignUp } from "@/app/[locale]/_shop/picker-sign-up";
import { sato } from "@/app/[locale]/_looks/sato";
import { PICKER_TRAP_FIELD } from "@/domain/picker-values";

/** The shared form of "Become a picker" (#1186), as a person fills it in. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let sent: Array<Record<string, unknown>>;
let answers: Array<() => Response>;

beforeEach(() => {
  sent = [];
  answers = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const next = answers.shift();
    if (!next) throw new TypeError("Failed to fetch");
    return next();
  }));
  window.scrollTo = () => {};
  document.body.innerHTML = "<div id=root></div>";
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const json = (status: number, body: object) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = () => document.body.textContent ?? "";
const byLabel = (label: string) => {
  const found = [...document.querySelectorAll("label")].find((item) => item.textContent === label)!;
  return (found.htmlFor ? document.getElementById(found.htmlFor) : found.querySelector("input")) as HTMLInputElement;
};
async function type(label: string, value: string) {
  const input = byLabel(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = async (element: Element) => act(async () => { (element as HTMLElement).click(); });
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === name)!;

const draw = (locale: "fi" | "en" = "fi") => act(async () => root.render(createElement(PickerSignUp, {
    key: locale, locale, country: "FI", today: "2027-07-01",
    shop: { contactPhone: "+358401234567", contactEmail: "", logoUrl: null, storefrontLook: "sato", storefrontTheme: "forest-harvest", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: true, chatEnabled: false },
    levels: { clean: "Kypsiä ja ehjiä.", needsCleaning: "Hyviä, lehtiä mukana." }, parts: sato.picker.parts,
  })));
/** Leaves the page and comes back to it, as with the Back button: the same page again, drawn from memory. */
async function leaveAndComeBack(locale?: "fi" | "en") {
  await act(async () => root.render(null));
  await draw(locale);
}

async function fillIn(name = "Mari Salo", mobile = "040 555 0132") {
  await draw();
  // The quality texts come from Settings.
  expect(text()).toContain("Kypsiä ja ehjiä.");
  await click(button("Ilmoittaudu"));
  await click(button("Jatka"));
  expect(text()).toContain("Kirjoita nimesi.");
  await type("Nimi", name);
  await type("Puhelinnumero", mobile);
  await type("Paikkakunta, jossa asut", "Ulvila");
  await click(button("Jatka"));
  await click(byLabel("Iltaisin"));
  await click(byLabel("Ei"));
  await click(byLabel("Joskus"));
  await click(button("Jatka"));
  await click(byLabel("Olen täyttänyt 18 vuotta ja asun Suomessa"));
}

it("sends what was typed with a key, and leaves the trap field empty", async () => {
  await fillIn();
  answers.push(json(201, { data: { received: true } }));
  await click(button("Lähetä"));
  expect(sent).toEqual([{ name: "Mari Salo", mobile: "040 555 0132", town: "Ulvila", weekdays: false, evenings: true, weekends: false, hasCar: false, experience: "SOMETIMES", message: null, language: "fi", confirmedAdultInFinland: true, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  expect(sent[0]).not.toHaveProperty(PICKER_TRAP_FIELD);
  expect(text()).toContain("Kiitos ilmoittautumisesta!");
  expect(text()).toContain("040 555 0132");
});

it("sends nothing until the person confirms to be 18 or over and to live in Finland (PICK-01)", async () => {
  await fillIn();
  // The second click takes the tick away.
  await click(byLabel("Olen täyttänyt 18 vuotta ja asun Suomessa"));
  await click(button("Lähetä"));
  expect(sent).toEqual([]);
  expect(text()).toContain("Voit ilmoittautua, jos olet täyttänyt 18 vuotta ja asut Suomessa.");
});

it("after a lost connection says so, and sends again with the same key", async () => {
  await fillIn();
  await click(button("Lähetä"));
  expect(text()).toContain("Emme tiedä, tuliko ilmoittautumisesi perille");
  answers.push(json(201, { data: { received: true } }));
  await click(button("Lähetä"));
  expect(sent).toHaveLength(2);
  expect(sent[1].idempotencyKey).toBe(sent[0].idempotencyKey);
  expect(text()).toContain("Kiitos ilmoittautumisesta!");
});

it("signs up a second person after Back with a key of their own (#1420)", async () => {
  answers.push(json(201, { data: { received: true } }), json(201, { data: { received: true } }));
  await fillIn();
  await click(button("Lähetä"));
  await leaveAndComeBack();
  await fillIn("Olli Salo", "040 555 0133");
  await click(button("Lähetä"));
  expect(sent.map(({ name }) => name)).toEqual(["Mari Salo", "Olli Salo"]);
  expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
});

it("opens from the beginning in the other language once somebody has signed up (#1420)", async () => {
  answers.push(json(201, { data: { received: true } }));
  await fillIn();
  await click(button("Lähetä"));
  await leaveAndComeBack("en");
  expect(text()).not.toContain("Thank you");
  expect(button("Sign up")).toBeTruthy();
});

it("opens from the beginning in the other language also for somebody who left while it was sending (#1420)", async () => {
  let arrive = () => {};
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { arrive = () => resolve(json(201, { data: { received: true } })()); })));
  await fillIn();
  await click(button("Lähetä"));
  await act(async () => root.render(null));
  await act(async () => arrive());
  await draw("en");
  expect(button("Sign up")).toBeTruthy();
});

it("keeps the step, what was typed and the key when the language changes after a lost answer", async () => {
  await fillIn();
  await click(button("Lähetä"));
  await leaveAndComeBack("en");
  answers.push(json(201, { data: { received: true } }));
  await click(button("Send"));
  expect(sent[1]).toMatchObject({ name: "Mari Salo", language: "en", idempotencyKey: sent[0].idempotencyKey });
});

it("keeps what was typed when the page was turned off or there were too many tries", async () => {
  await fillIn();
  answers.push(json(404, { code: "NOT_AVAILABLE" }), json(429, { code: "TOO_MANY_REQUESTS" }));
  await click(button("Lähetä"));
  expect(text()).toContain("Emme ota nyt uusia poimijoita");
  expect(text()).toContain("Soita +358 40 123 4567");
  await click(button("Lähetä"));
  expect(text()).toContain("Odota 15 minuuttia tai soita meille.");
  expect(byLabel("Olen täyttänyt 18 vuotta ja asun Suomessa").checked).toBe(true);
  await click(button("Takaisin"));
  await click(button("Takaisin"));
  expect(byLabel("Nimi").value).toBe("Mari Salo");
});

it("hides the trap field from people, the keyboard and screen readers", async () => {
  await fillIn();
  const trap = document.querySelector<HTMLInputElement>(`input[name="${PICKER_TRAP_FIELD}"]`)!;
  expect(trap).toMatchObject({ value: "", tabIndex: -1, autocomplete: "off" });
  expect(trap.getAttribute("aria-hidden")).toBe("true");
  expect(PICKER_TRAP_FIELD).not.toMatch(/website|url|email|name|phone|tel|address/i);
});
