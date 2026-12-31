// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// Looks that are not built yet: one with a single theme, one with two, and one that is not finished.
vi.mock("@/domain/storefront-look-registry", async (importOriginal) => {
  const { STOREFRONT_LOOKS } = await importOriginal<typeof import("@/domain/storefront-look-registry")>();
  return { STOREFRONT_LOOKS: { classic: STOREFRONT_LOOKS.classic, kirkas: { name: "Kirkas", about: "Clean and modern.", themes: [{ key: "metsa", name: "Metsä" }] }, avara: { name: "Avara", about: "Roomy.", themes: [{ key: "mustikka", name: "Mustikka" }, { key: "havu", name: "Havu" }] }, ruutu: { name: "Ruutu", unfinished: true, themes: [{ key: "lakka", name: "Lakka" }] } } };
});

import { StorefrontTheme } from "@/app/admin/theme/storefront-theme";
import type { ThemeState, ThemeVersion } from "@/app/admin/theme/theme-requests";
import { emptyFrames } from "./empty-frames";

let root: Root;
let state: ThemeState;
let writes: string[];
const version = (number: number, lookKey: string, themeKey: string, status: ThemeVersion["status"] = "SUPERSEDED") => ({ id: `v${number}`, version: number, lookKey, themeKey, status, updatedAt: "2027-06-20T07:05:00.000Z", publishedAt: "2027-06-01T07:00:00.000Z", publishedByName: "Maija Mäkinen" }) as ThemeVersion;
const live = (lookKey: string, themeKey: string, more: Partial<ThemeState> = {}) => ({ publishedLook: lookKey, publishedTheme: themeKey, draft: null, versions: [], beforeRedesign: null, ...more }) as ThemeState;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  emptyFrames();
  Object.assign(HTMLElement.prototype, { showPopover: () => undefined, hidePopover: () => undefined });
  writes = [];
  vi.stubGlobal("ResizeObserver", class { constructor(private measured: (entries: unknown[]) => void) {} observe() { this.measured([{ contentRect: { width: 590, height: 400 } }]); } disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method) {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      writes.push([init.method, String(input).replace("/api/admin/storefront-theme", ""), body && `${body.lookKey}.${body.themeKey}`].filter(Boolean).join(" "));
      state = init.method === "PUT" ? { ...state, draft: { id: "draft", ...body } } : { ...state, draft: null };
    }
    return Response.json({ data: state });
  });
  document.body.innerHTML = '<div id="ui-header-actions"></div>';
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
async function open(view: "theme" | "history", now: ThemeState) {
  state = now;
  await act(async () => root.render(<StorefrontTheme view={view} access={{ photos: true, theme: true }} />));
  await settle();
}
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()); await settle(); };
const button = (name: string) => [...document.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
const radios = (name: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].map(({ value, checked }) => value + (checked ? "*" : ""));
const radio = (value: string) => document.querySelector(`input[value="${value}"]`);
const heads = () => [...document.querySelectorAll(".ui-theme-choice h2")].map((head) => head.textContent);
const picture = () => document.querySelector("[role=img]")!.getAttribute("aria-label");

it("offers the finished looks, and the theme only where there is a choice", async () => {
  await open("theme", live("kirkas", "metsa"));
  expect(document.querySelector("nav a")!.textContent).toBe("Look and theme");
  expect(radios("look")).toEqual(["kirkas*", "avara", "ruutu"]);
  expect(heads()).toEqual(["Choose a look"]);
  expect(radio("kirkas")!.closest("label")!.textContent).toBe("KirkasClean and modern.Live");

  await click(radio("avara"));
  expect(heads()).toEqual(["Choose a look", "Theme in Avara"]);
  expect(radios("theme")).toEqual(["mustikka*", "havu"]);
  await click(radio("havu"));
  expect(picture()).toBe("The shop in Avara, Havu");
  expect(document.querySelector(".ui-theme-banner")!.textContent).toContain("Customers still see Kirkas, Metsä.");

  // The theme tried last is there again after looking at another look.
  await click(radio("kirkas"));
  await click(radio("avara"));
  expect(writes).toEqual(["PUT avara.mustikka", "PUT avara.havu", "DELETE /drafts/draft", "PUT avara.havu"]);

  await click(button("Publish"));
  expect(document.querySelector("[role=dialog]")!.textContent).toContain("Publish Avara, Havu?");
  expect(document.querySelector("[role=dialog]")!.textContent).toContain("Reservations already started are not lost.");
});

it("lets staff try a look that is not finished, but not publish it", async () => {
  await open("theme", live("kirkas", "metsa"));
  expect(radio("ruutu")!.closest("label")!.textContent).toBe("RuutuNot finished");
  await click(radio("ruutu"));
  expect(writes).toEqual(["PUT ruutu.lakka"]);
  expect(picture()).toBe("The shop in Ruutu, Lakka");
  expect(document.querySelector(".ui-theme-banner")!.textContent).toContain("Ruutu is not finished, so you can try it but not publish it yet.");
  expect(button("Publish")!.getAttribute("aria-disabled")).toBe("true");
  await click(button("Publish"));
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await click(button("Try in the shop"));
  expect(writes.at(-1)).toBe("POST /try");
});

it("keeps the themes of the shop before the redesign while it is live, but never lists it as a look", async () => {
  await open("theme", live("classic", "nordic-ink"));
  expect(radios("look")).toEqual(["kirkas", "avara", "ruutu"]);
  expect(heads()).toEqual(["Choose a look", "Theme in the shop before the redesign"]);
  expect(radios("theme")).toEqual(["forest-harvest", "nordic-ink*", "berry-season", "arctic-mist", "midnight-spruce"]);
  await click(radio("kirkas"));
  expect(heads()).toEqual(["Choose a look"]);
  await click(button("Discard"));
  expect(picture()).toBe("The shop in Nordic ink");
});

it("puts the shop before the redesign last in History, once, also when it is older than the list", async () => {
  const before = version(2, "classic", "nordic-ink");
  await open("history", live("kirkas", "metsa", { versions: [version(4, "kirkas", "metsa", "PUBLISHED"), version(3, "avara", "havu"), before, version(1, "classic", "arctic-mist")], beforeRedesign: before }));
  const names = () => [...document.querySelectorAll(".ui-theme-history strong")].map((name) => name.textContent);
  expect(names()).toEqual(["Kirkas, Metsä", "Avara, Havu", "Arctic mist", "The shop before the redesign"]);
  expect(document.querySelector(".ui-theme-history > li:last-child")!.textContent).toContain("It is always here.");

  await open("history", live("kirkas", "metsa", { versions: [version(20, "kirkas", "metsa", "PUBLISHED")], beforeRedesign: before }));
  await act(async () => root.render(<StorefrontTheme key="again" view="history" access={{ photos: true, theme: true }} />));
  await settle();
  expect(names()).toEqual(["Kirkas, Metsä", "The shop before the redesign"]);
  await click(button("Go back to The shop before the redesign"));
  expect(document.querySelector("[role=dialog]")!.textContent).toContain("Go back to The shop before the redesign?");
  await click(document.querySelector("[role=dialog] button[type=submit]"));
  expect(writes).toEqual(["POST /versions/v2/rollback"]);
});

it("shows that line as live before the first publish", async () => {
  await open("history", live("classic", "forest-harvest"));
  expect(document.querySelector(".ui-theme-history")!.textContent).toBe("The shop before the redesignIt is always here.Live");
});
