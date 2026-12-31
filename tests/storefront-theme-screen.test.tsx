// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { StorefrontTheme } from "@/app/admin/theme/storefront-theme";
import type { ThemeState, ThemeVersion } from "@/app/admin/theme/theme-requests";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { emptyFrames } from "./empty-frames";

type Key = ThemeState["publishedTheme"];
const version = (number: number, themeKey: Key, status: ThemeVersion["status"] = "SUPERSEDED"): ThemeVersion => ({ id: `v${number}`, version: number, lookKey: "classic", themeKey, status, updatedAt: "2026-06-02T07:12:00.000Z", publishedAt: number ? "2026-05-01T07:00:00.000Z" : null, publishedByName: number ? "Maija Mäkinen" : null });

let container: HTMLDivElement;
let root: Root;
let state: ThemeState;
let writes: string[];
/** Runs before the server handles the next write, such as a colleague who is faster. */
let meanwhile: (() => void) | null;
/** The next write: its answer is lost after it was saved, or it waits until released. */
let lost: boolean;
let hold: Promise<void> | null;
let down: boolean;

function publish(themeKey: Key) {
  const old = state.versions.map((item) => ({ ...item, status: "SUPERSEDED" as const }));
  const next = Math.max(0, ...old.map((item) => item.version)) + 1;
  state = { ...state, publishedTheme: themeKey, draft: null, versions: [version(next, themeKey, "PUBLISHED"), ...(old.length ? old : [version(0, state.publishedTheme)])] };
}

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input).replace("/api/admin/storefront-theme", "");
  if (down) throw new TypeError("Failed to fetch");
  if (init?.method) {
    const body = init.body ? JSON.parse(String(init.body)) as { themeKey: Key } : null;
    writes.push(`${init.method} ${path}${body ? ` ${body.themeKey}` : ""}`.replace("  ", " "));
    if (hold) await hold;
    meanwhile?.();
    meanwhile = null;
    if (path === "/try") return Response.json({ data: null });
    if (init.method === "PUT") state = { ...state, draft: { id: "draft", lookKey: "classic", themeKey: body!.themeKey } };
    else if (init.method === "DELETE") state = { ...state, draft: null };
    else if (path.endsWith("/publish")) {
      if (state.draft?.themeKey !== body!.themeKey) return Response.json({ code: "STALE_VERSION", message: "Changed" }, { status: 409 });
      publish(state.draft.themeKey);
    } else publish(state.versions.find(({ id }) => path === `/versions/${id}/rollback`)!.themeKey);
    if (lost) { lost = false; throw new TypeError("Failed to fetch"); }
  }
  return Response.json({ data: state });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  emptyFrames();
  Object.assign(HTMLElement.prototype, { showPopover: () => undefined, hidePopover: () => undefined });
  state = { publishedLook: "classic", publishedTheme: "forest-harvest", draft: null, versions: [], beforeRedesign: null };
  writes = []; meanwhile = null; lost = false; hold = null; down = false;
  vi.stubGlobal("ResizeObserver", class { constructor(private measured: (entries: unknown[]) => void) {} observe() { this.measured([{ contentRect: { width: 590, height: 400 } }]); } disconnect() {} });
  vi.spyOn(globalThis, "fetch").mockImplementation(server);
  document.body.innerHTML = '<div id="ui-header-actions"></div>';
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
async function open(view: "theme" | "history" = "theme", access = { photos: true, theme: true }) {
  await act(async () => root.render(<><StorefrontTheme view={view} access={access} /><AdminToastRegion /></>));
  await settle();
}
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.querySelector(".ui-button-states > [aria-hidden=false]")?.textContent ?? item.textContent) === name);
async function press(name: string) {
  const dialog = document.querySelector("[role=dialog]");
  await act(async () => button(name, dialog ?? document)!.click());
  await settle();
}
const radio = (key: Key) => document.querySelector<HTMLInputElement>(`input[value="${key}"]`)!;
async function choose(key: Key) {
  await act(async () => radio(key).click());
  await settle();
}
const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";
const preview = () => document.querySelector("[role=img]")?.getAttribute("aria-label");
const shopLink = () => document.querySelector("#ui-header-actions a")?.getAttribute("href");
const frame = () => document.querySelector("iframe")!;
const canPublish = () => button("Publish")!.getAttribute("aria-disabled") !== "true";

describe("trying a theme", () => {
  it("shows the choice here and says what customers still see", async () => {
    await open();
    expect(preview()).toBe("The shop in Forest harvest");
    expect(canPublish()).toBe(false);
    expect(shopLink()).toBe("/fi");

    await choose("nordic-ink");
    expect(writes).toEqual(["PUT nordic-ink"]);
    expect(preview()).toBe("The shop in Nordic ink");
    expect(text(".ui-theme-banner")).toContain("Not published. Customers still see Forest harvest.");
    expect(shopLink()).toBeUndefined();
    expect([...document.querySelectorAll("#ui-header-actions > *")].map((item) => item.textContent)).toEqual(["Try in the shop", "Publish"]);
    expect(frame().getAttribute("src")).toBe("/fi?look-preview=classic.nordic-ink");
    // A picture: nothing in it can be used or reached with the keyboard.
    expect(frame().inert && frame().tabIndex === -1).toBe(true);
    expect(canPublish()).toBe(true);
  });

  it("takes the choice back with Discard or by choosing the live theme", async () => {
    state.draft = { id: "draft", lookKey: "classic", themeKey: "nordic-ink" };
    await open();
    await press("Discard");
    expect(document.querySelector(".ui-theme-banner")).toBeNull();
    expect(document.activeElement).toBe(radio("forest-harvest"));
    await choose("berry-season");
    await choose("forest-harvest");
    expect(writes).toEqual(["DELETE /drafts/draft", "PUT berry-season", "DELETE /drafts/draft"]);
    expect(canPublish()).toBe(false);
  });

  it("saves only the last of several quick choices, and publishes nothing before that", async () => {
    await open();
    let release!: () => void;
    hold = new Promise((resolve) => { release = resolve; });
    await choose("nordic-ink");
    await choose("berry-season");
    await choose("arctic-mist");
    expect(preview()).toBe("The shop in Arctic mist");
    expect(canPublish()).toBe(false);
    hold = null;
    release();
    await settle();
    expect(writes).toEqual(["PUT nordic-ink", "PUT arctic-mist"]);
    expect(radio("arctic-mist").checked).toBe(true);
    expect(canPublish()).toBe(true);
  });

  it("returns to what is saved when a choice cannot be saved", async () => {
    await open();
    down = true;
    await choose("nordic-ink");
    expect(text("[role=alert]")).toContain("Your choice was not saved.");
    expect(preview()).toBe("The shop in Forest harvest");
  });
});

describe("Try in the shop", () => {
  const tab = { location: { href: "" }, close: vi.fn() };
  beforeEach(() => { tab.location.href = ""; tab.close.mockReset(); vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window); state.draft = { id: "draft", lookKey: "classic", themeKey: "nordic-ink" }; });

  it("opens the shop only after this browser may show the draft", async () => {
    await open();
    let release!: () => void;
    hold = new Promise((resolve) => { release = resolve; });
    await press("Try in the shop");
    expect(window.open).toHaveBeenCalledOnce();
    expect(tab.location.href).toBe("");
    release();
    await settle();
    expect(writes).toEqual(["POST /try"]);
    expect(tab.location.href).toBe("/fi");
  });

  it("closes the empty tab and says so when the shop does not answer", async () => {
    await open();
    down = true;
    await press("Try in the shop");
    expect(tab.close).toHaveBeenCalledOnce();
    expect(text("[role=alert]")).toContain("The shop did not open.");
  });

  it("waits until the choice is saved", async () => {
    await open();
    hold = new Promise(() => undefined);
    await choose("berry-season");
    await press("Try in the shop");
    expect(writes).toEqual(["PUT berry-season"]);
  });
});

describe("publishing", () => {
  it("publishes after one question, and Undo goes back also after the very first time", async () => {
    await open();
    await choose("nordic-ink");
    await press("Publish");
    expect(text("[role=dialog]")).toContain("Publish Nordic ink?");
    expect(text("[role=dialog]")).toContain("You can go back to Forest harvest in History.");
    await press("Publish");
    expect(writes.at(-1)).toBe("POST /drafts/draft/publish nordic-ink");
    expect(text(".ui-toast")).toContain("Nordic ink is live");
    expect(radio("nordic-ink").closest("label")!.textContent).toContain("Live");

    await press("Undo");
    expect(text("[role=dialog]")).toContain("Go back to Forest harvest?");
    expect(button("Keep Nordic ink")).toBeDefined();
    await press("Go back");
    expect(writes.at(-1)).toBe("POST /versions/v0/rollback");
    expect(preview()).toBe("The shop in Forest harvest");
  });

  it("does not publish a colleague's later choice, and shows it (#809)", async () => {
    state.draft = { id: "draft", lookKey: "classic", themeKey: "nordic-ink" };
    await open();
    meanwhile = () => { state = { ...state, draft: { id: "draft", lookKey: "classic", themeKey: "berry-season" } }; };
    await press("Publish");
    await press("Publish");
    expect(state.publishedTheme).toBe("forest-harvest");
    expect(text("[role=alert]")).toContain("Nordic ink is not live. Somebody chose Berry season meanwhile.");
    expect(preview()).toBe("The shop in Berry season");
    await open("history");
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("says so when a colleague published something else meanwhile", async () => {
    state.draft = { id: "draft", lookKey: "classic", themeKey: "nordic-ink" };
    await open();
    meanwhile = () => publish("berry-season");
    await press("Publish");
    await press("Publish");
    expect(text("[role=alert]")).toContain("Customers see Berry season.");
    expect(canPublish()).toBe(false);
  });

  it("looks again when the answer is lost", async () => {
    state.draft = { id: "draft", lookKey: "classic", themeKey: "nordic-ink" };
    await open();
    lost = true;
    await press("Publish");
    await press("Publish");
    expect(text(".ui-toast")).toContain("Nordic ink is live");
    expect(document.querySelector("[role=alert]")).toBeNull();
  });
});

describe("history", () => {
  it("offers the way back only to a theme that is not live", async () => {
    state = { ...state, publishedTheme: "forest-harvest", draft: { id: "draft", lookKey: "classic", themeKey: "midnight-spruce" }, beforeRedesign: version(3, "forest-harvest", "PUBLISHED"), versions: [version(3, "forest-harvest", "PUBLISHED"), version(2, "arctic-mist"), version(0, "forest-harvest")] };
    await open("history");
    const rows = [...document.querySelectorAll(".ui-theme-history > li")];
    expect(rows.map((row) => row.querySelector("button")?.getAttribute("aria-label") ?? null)).toEqual(["Go back to Arctic mist", null, null]);
    expect(rows[0].textContent).toContain("Published by Maija Mäkinen.");
    expect(rows[1].textContent).toContain("The first look of the shop, until");

    await press("Go back to Arctic mist");
    expect(text("[role=dialog]")).toContain("Midnight spruce, which is not published, is discarded.");
    await press("Go back");
    expect(writes).toEqual(["POST /versions/v2/rollback"]);
  });

  it("explains itself before the first publish", async () => {
    await open("history");
    expect(text(".ui-theme-history")).toBe("The shop before the redesignIt is always here.Live");
  });
});

it("shows only the tabs the person may open, and offers to load again", async () => {
  down = true;
  await open("theme", { photos: false, theme: true });
  expect([...document.querySelectorAll("nav a")].map((link) => link.textContent)).toEqual(["Look and theme", "History"]);
  expect(text("main")).toContain("The themes did not load");
  down = false;
  await press("Try again");
  expect(preview()).toBe("The shop in Forest harvest");
});
