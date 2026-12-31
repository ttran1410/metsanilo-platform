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

async function fillIn() {
  await act(async () => root.render(createElement(PickerSignUp, {
    locale: "fi", country: "FI", idempotencyKey: "00000000-0000-4000-8000-000000000001", today: "2027-07-01",
    shop: { contactPhone: "+358401234567", contactEmail: "", logoUrl: null, storefrontLook: "sato", storefrontTheme: "forest-harvest", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: true, chatEnabled: false },
    levels: { clean: "Kypsiä ja ehjiä.", needsCleaning: "Hyviä, lehtiä mukana." }, parts: sato.picker.parts,
  })));
  // The quality texts come from Settings.
  expect(text()).toContain("Kypsiä ja ehjiä.");
  await click(button("Ilmoittaudu"));
  await click(button("Jatka"));
  expect(text()).toContain("Kirjoita nimesi.");
  await type("Nimi", "Mari Salo");
  await type("Puhelinnumero", "040 555 0132");
  await type("Paikkakunta, jossa asut", "Ulvila");
  await click(button("Jatka"));
  await click(byLabel("Iltaisin"));
  await click(byLabel("Ei"));
  await click(byLabel("Joskus"));
  await click(button("Jatka"));
  await click(byLabel("Olen täyttänyt 18 vuotta ja asun Suomessa"));
}

it("sends what was typed with the page's key, and leaves the trap field empty", async () => {
  await fillIn();
  answers.push(json(201, { data: { received: true } }));
  await click(button("Lähetä"));
  expect(sent).toEqual([{ name: "Mari Salo", mobile: "040 555 0132", town: "Ulvila", weekdays: false, evenings: true, weekends: false, hasCar: false, experience: "SOMETIMES", message: null, language: "fi", confirmedAdultInFinland: true, idempotencyKey: "00000000-0000-4000-8000-000000000001" }]);
  expect(sent[0]).not.toHaveProperty(PICKER_TRAP_FIELD);
  expect(text()).toContain("Kiitos ilmoittautumisesta!");
  expect(text()).toContain("040 555 0132");
});

it("after a lost connection says so, and sends again with the same key", async () => {
  await fillIn();
  await click(button("Lähetä"));
  expect(text()).toContain("Emme tiedä, tuliko ilmoittautumisesi perille");
  answers.push(json(201, { data: { received: true } }));
  await click(button("Lähetä"));
  expect(sent.map(({ idempotencyKey }) => idempotencyKey)).toEqual(["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000001"]);
  expect(text()).toContain("Kiitos ilmoittautumisesta!");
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
