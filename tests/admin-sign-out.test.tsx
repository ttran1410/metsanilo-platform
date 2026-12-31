// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/admin/profile", useSearchParams: () => new URLSearchParams() }));

import { AdminMenu } from "@/app/admin/menu";
import { readInboxDraft, saveInboxDraft } from "@/lib/browser-storage";
import { MyProfile } from "@/app/admin/profile/my-profile";

type Answer = Response | "nothing" | Promise<Response>;
const SIGN_OUT = "/api/auth/better/sign-out";
let frame: HTMLDivElement;
let root: Root;
let answer: () => Answer;
let hidden: Element[];

const menu = createElement(AdminMenu, { items: [], counts: {}, role: "STAFF", displayName: "Mika Salonen", onOpenShortcutHelp: () => {} });
const profile = createElement(MyProfile, { person: { displayName: "Mika Salonen", email: "mika@example.test", role: "STAFF" } });
const places: Array<[string, boolean, ReactElement]> = [["the account menu", false, menu], ["the phone menu", true, menu], ["My profile on a phone", true, profile]];

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function open(phone: boolean, page: ReactElement) {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  await act(async () => root.render(page));
  await settle();
}
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((element) => shownText(element) === name);
const click = async (name: string) => { await act(async () => button(name)!.click()); await settle(); };
const dialog = () => document.querySelector("[role=dialog]");
const requests = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === SIGN_OUT);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  router.push.mockReset();
  hidden = [];
  answer = () => Response.json({ success: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover(this: Element) { hidden.push(this); } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (url !== SIGN_OUT) return Response.json({ data: { currentSessionId: null, sessions: [] } });
    const response = await answer();
    if (response === "nothing") throw new TypeError("Failed to fetch");
    return response;
  });
  frame = document.createElement("div");
  frame.className = "admin-app";
  const container = document.createElement("div");
  frame.append(container);
  document.body.append(frame);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  frame.remove();
  vi.restoreAllMocks();
});

describe.each(places)("signing out from %s (#1111)", (_place, phone, page) => {
  it("says that it runs, sends one request, and opens the sign-in page only after the answer", async () => {
    let confirm!: (response: Response) => void;
    answer = () => new Promise((resolve) => { confirm = resolve; });
    await open(phone, page);
    await click("Sign out");
    expect(button("Sign out")).toBeUndefined();
    await click("Signing out…");
    expect(requests()).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();
    confirm(Response.json({ success: true }));
    await settle();
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
    // Until that page is there, another click must not send it again.
    await click("Signing out…");
    expect(requests()).toHaveLength(1);
  });

  it.each<[string, () => Answer, string]>([
    ["no connection", () => "nothing", "it is not known if you were signed out"],
    ["a server error", () => new Response("<h1>Error</h1>", { status: 500 }), "The shop could not sign you out."],
    ["a refusal", () => Response.json({ code: "INVALID_ORIGIN" }, { status: 403 }), "The shop could not sign you out."],
  ])("stays after %s, says so, and trying again signs out", async (_name, failing, reason) => {
    answer = failing;
    await open(phone, page);
    await click("Sign out");
    expect(router.push).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain("You may still be signed in");
    expect(dialog()!.textContent).toContain(reason);
    expect(document.activeElement).toBe(button("Try again"));
    await click("Try again");
    expect(requests()).toHaveLength(2);
    expect(router.push).not.toHaveBeenCalled();
    answer = () => Response.json({ success: true });
    await click("Try again");
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
  });
});

describe("signing out (#1111)", () => {
  it("removes unsent replies, and keeps them while the person may still be signed in (#1203)", async () => {
    saveInboxDraft("mika", "conversation", "Luonnos");
    answer = () => "nothing";
    await open(false, menu);
    await click("Sign out");
    expect(readInboxDraft("mika", "conversation").text).toBe("Luonnos");
    answer = () => Response.json({ success: true });
    await click("Try again");
    expect(readInboxDraft("mika", "conversation").text).toBe("");
  });

  it("opens the sign-in page when the session had already ended", async () => {
    answer = () => Response.json({ code: "UNAUTHORIZED" }, { status: 401 });
    await open(false, menu);
    await click("Sign out");
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
    expect(dialog()).toBeNull();
  });

  it("closes the account menu, which would lie over the message, and puts the message outside the menu", async () => {
    answer = () => "nothing";
    await open(false, menu);
    await click("Sign out");
    expect(hidden).toEqual([document.querySelector(".ui-account-panel")]);
    expect(dialog()!.parentElement!.parentElement).toBe(frame);
  });

  it("says that trying again runs, and does not send it twice", async () => {
    answer = () => "nothing";
    await open(false, menu);
    await click("Sign out");
    answer = () => new Promise(() => {});
    await click("Try again");
    const again = [...dialog()!.querySelectorAll("button")].find((element) => element.textContent === "Signing out…")!;
    await act(async () => again.click());
    expect(requests()).toHaveLength(2);
  });

  it("lets the person stay", async () => {
    answer = () => "nothing";
    await open(false, menu);
    await click("Sign out");
    await click("Not now");
    expect(dialog()).toBeNull();
    expect(button("Sign out")).toBeDefined();
    expect(router.push).not.toHaveBeenCalled();
  });
});
