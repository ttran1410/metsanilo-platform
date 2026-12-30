// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneField } from "@/app/phone-field";
import { readPhone } from "@/domain/phone-number";

let container: HTMLDivElement;
let root: Root;
/** What the form keeps, and how often the field changed it. */
let kept: string;
const changed = vi.fn();
/** As the form does it, for a customer that it fills in. */
function fill(value: string) {
  kept = value;
  root.render(<PhoneField home="FI" aria-label="Phone" value={kept} onChange={(next) => { changed(next); fill(next); }} />);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  changed.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const open = (start = "") => act(async () => fill(start));
const number = () => container.querySelector<HTMLInputElement>('input[type="tel"]')!;
const country = () => container.querySelector<HTMLButtonElement>("button")!;
const find = () => container.querySelector<HTMLInputElement>('input[aria-label="Find a country"]');
const options = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => options().map((option) => option.textContent);
async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = () => act(async () => { number().focus(); number().blur(); });
const press = (key: string) => act(async () => { find()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const openList = () => act(async () => country().click());

describe("the number", () => {
  it("keeps the first zero that somebody typed, and saves without it", async () => {
    await open();
    expect(country().getAttribute("aria-label")).toBe("Country code: Finland, +358");
    await type(number(), "0401234567");
    await leave();
    expect(number().value).toBe("040 123 4567");
    expect(readPhone(kept).saved).toBe("+358401234567");
  });

  it.each([["+46701234567"], ["0046 70 123 45 67"], ["+46 (0)70-123 45 67"]])("takes the country from %s", async (typed) => {
    await open();
    await type(number(), typed);
    expect(country().textContent).toBe("+46");
    await leave();
    expect(number().value).toBe("70 123 45 67");
    expect(readPhone(kept).saved).toBe("+46701234567");
  });

  // The last four begin with their own country code once more.
  it.each(["+358401234567", "+46701234567", "+40123", "040 555", "ask her son", "+393931234567", "+46462221000", "+919112345678", "+84841234567"])("does not change %s when nobody touched it", async (saved) => {
    await open(saved);
    await leave();
    await leave();
    expect(changed).not.toHaveBeenCalled();
  });

  it("keeps a number that begins like its country code, however often the field is left", async () => {
    await open();
    await type(number(), "+39 393 123 4567");
    await leave();
    await leave();
    expect([country().textContent, number().value]).toEqual(["+39", "393 123 456 7"]);
    expect(readPhone(kept).saved).toBe("+393931234567");
  });

  it("is back at the saved number when somebody types the same one again", async () => {
    await open("+358401234567");
    await type(number(), "40 123 456");
    expect(kept).toBe("40 123 456");
    await type(number(), "040 123 4567");
    expect(kept).toBe("+358401234567");
    expect(number().value).toBe("040 123 4567");
  });

  it("shows the number of a customer that the form filled in, with its country", async () => {
    await open();
    await type(number(), "Sof");
    await act(async () => fill("+46701234567"));
    expect([country().textContent, number().value]).toEqual(["+46", "70 123 45 67"]);
    await act(async () => fill(""));
    expect([country().textContent, number().value]).toEqual(["+358", ""]);
  });
});

describe("the list of countries", () => {
  it("starts with the nearest countries, and reads the number with the chosen one", async () => {
    await open();
    await type(number(), "070 123 45 67");
    await openList();
    expect(names().slice(0, 7)).toEqual(["Finland+358", "Sweden+46", "Norway+47", "Denmark+45", "Estonia+372", "Latvia+371", "Lithuania+370"]);
    expect(new Set(names()).size).toBe(names().length);
    await act(async () => options()[1].click());
    expect(find()).toBeNull();
    expect(document.activeElement).toBe(number());
    expect(readPhone(kept).saved).toBe("+46701234567");
  });

  it.each(["+358 70 123 45 67", "(+358) 70 123 45 67", "00358 (0)70 123 45 67", "\u202a070 123 45 67"])("saves %s for the country that was chosen after it", async (typed) => {
    await open();
    await type(number(), typed);
    await openList();
    await act(async () => options()[1].click());
    expect(country().textContent).toBe("+46");
    expect(readPhone(kept).saved).toBe("+46701234567");
  });

  it("finds a country by its name in both languages and by its code, with the keyboard", async () => {
    await open();
    await openList();
    expect(document.activeElement).toBe(find());
    await type(find()!, "ruots");
    expect(names()).toEqual(["Sweden+46"]);
    await type(find()!, "0037");
    expect(names()).toEqual(expect.arrayContaining(["Estonia+372", "Latvia+371", "Lithuania+370"]));
    expect(names()).not.toContain("Finland+358");
    await type(find()!, "united");
    const second = names()[1];
    await press("ArrowDown");
    expect(document.getElementById(find()!.getAttribute("aria-activedescendant")!)!.textContent).toBe(second);
    await press("Enter");
    expect(second).toContain(country().textContent);
    expect(document.activeElement).toBe(number());
  });

  it("marks the country of the number, so Enter alone does not change it (#1229)", async () => {
    await open("+46701234567");
    await openList();
    expect(document.getElementById(find()!.getAttribute("aria-activedescendant")!)!.textContent).toBe("Sweden+46");
    await press("Enter");
    expect(country().textContent).toBe("+46");
    expect(changed).not.toHaveBeenCalled();
  });

  it("says when no country matches", async () => {
    await open();
    await openList();
    await type(find()!, "atlantis");
    expect(container.querySelector('[role="status"]')!.textContent).toBe("No country found.");
    await press("Enter");
    expect(find()).not.toBeNull();
  });

  it("closes with Escape, and the dialog around it stays open", async () => {
    const outside = vi.fn();
    document.addEventListener("keydown", outside, { once: true });
    await open();
    await openList();
    await press("Escape");
    expect(find()).toBeNull();
    expect(document.activeElement).toBe(country());
    expect(outside).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    document.removeEventListener("keydown", outside);
  });
});
