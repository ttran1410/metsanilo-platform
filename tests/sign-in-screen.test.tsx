// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => window.location.pathname }));

import { ChangePasswordForm } from "@/app/admin/change-password/form";
import { PASSWORD_RULES } from "@/app/admin/change-password/password-rules";
import { LoginForm } from "@/app/admin/login/form";
import { signInEmail } from "@/app/admin/login/sign-in-email";
import { deviceOf } from "@/app/admin/profile/devices";
import { MyProfile } from "@/app/admin/profile/my-profile";
import { SessionGuard } from "@/app/admin/session-guard";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { PASSWORD_RULE } from "@/domain/passwords";
import { normalizeUserAgent } from "@/lib/auth-integration";

const NOW = "2026-12-29T12:00:00.000Z";
const OLD = "OldSecret1!";
const NEW = "NewSecret2?";
type Answer = Response | "nothing" | Promise<Response>;
type Sent = { method: string; path: string; body: Record<string, unknown> | undefined };

let container: HTMLDivElement;
let root: Root;
let sent: Sent[];
let answer: (request: Sent) => Answer;

const json = (status: number, body: object = {}) => Response.json(body, { status });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date(NOW) });
  Object.values(router).forEach((call) => call.mockReset());
  sent = [];
  answer = () => json(200, { data: {} });
  signInEmail.set("");
  localStorage.clear();
  window.history.replaceState(null, "", "/admin/profile");
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = { method: init?.method ?? "GET", path: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    const response = await answer(request);
    if (response === "nothing") throw new TypeError("Failed to fetch");
    return response;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function show(page: ReactElement) {
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), page, createElement(AdminToastRegion))));
  await settle();
}
const text = (selector?: string) => shownText(selector ? container.querySelector(selector)! : container) ?? "";
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()); await settle(); };
const button = (name: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
const input = (name: string) => container.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
const type = (name: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(name), value);
  input(name).dispatchEvent(new Event("input", { bubbles: true }));
});
const errorOf = (name: string) => (input(name).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)).find((element) => element?.classList.contains("ui-field-error"))?.textContent;
const changes = () => sent.filter(({ method }) => method !== "GET");

describe("signing in (#962)", () => {
  const signIn = async (email = " maria@example.test ", secret = OLD) => { await type("email", email); await type("password", secret); await click(button("Sign in")); };

  it("opens the page the person wanted", async () => {
    await show(createElement(LoginForm, { next: "/admin/orders?view=unpaid" }));
    await signIn();
    expect(sent).toEqual([{ method: "POST", path: "/api/auth/better/sign-in/email", body: { email: "maria@example.test", password: OLD, rememberMe: false } }]);
    expect(router.push.mock.calls).toEqual([["/admin/orders?view=unpaid"]]);
  });

  it.each(["INVALID_EMAIL_OR_PASSWORD", "INVALID_EMAIL"])("does not say which of the two is wrong (%s), and empties only the password", async (code) => {
    answer = () => json(401, { code });
    await show(createElement(LoginForm, { next: "/admin" }));
    await signIn();
    expect(text("[role=alert]")).toBe("Email or password is wrong. Check both and try again.");
    expect([input("email").value, input("password").value]).toEqual(["maria@example.test", ""]);
    expect(document.activeElement).toBe(input("password"));
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each<[string, () => Answer, string]>([
    ["suspended", () => json(401, { code: "ACCOUNT_SUSPENDED" }), "Your account is suspended."],
    ["too many tries", () => json(429, { code: "INVALID_EMAIL_OR_PASSWORD" }), "Too many tries."],
    ["a preview", () => json(403, { code: "PREVIEW_AUTH_DISABLED" }), "Nobody can sign in to a preview."],
    ["a page that is no JSON", () => new Response("<h1>Bad gateway</h1>", { status: 502 }), "You are not signed in."],
    ["no connection", () => "nothing", "The shop did not answer."],
  ])("says what is wrong and keeps the password: %s", async (_name, response, title) => {
    answer = response;
    await show(createElement(LoginForm, { next: "/admin" }));
    await signIn();
    expect(text("[role=alert]")).toContain(title);
    expect(input("password").value).toBe(OLD);
    expect(button("Sign in")!.getAttribute("aria-disabled")).toBeNull();
  });

  it("never puts the password in the address when it is sent before the page is ready", () => {
    container.innerHTML = renderToString(createElement(LoginForm, { next: "/admin" }));
    expect(container.querySelector("form")!.method).toBe("post");
  });

  it("asks for what is missing before it asks the shop", async () => {
    await show(createElement(LoginForm, { next: "/admin" }));
    await signIn("  ", "");
    expect([errorOf("email"), errorOf("password")]).toEqual(["Write your email.", "Write your password."]);
    expect(document.activeElement).toBe(input("email"));
    expect(sent).toEqual([]);
  });

  it("tells somebody whose first password is too old what to do, and lets them go back", async () => {
    answer = () => json(401, { code: "TEMPORARY_PASSWORD_EXPIRED" });
    await show(createElement(LoginForm, { next: "/admin" }));
    await signIn();
    expect(text("h1")).toBe("This first password is too old");
    expect(document.activeElement).toBe(container.querySelector("h1"));
    await click(button("Back to sign in"));
    expect([input("email").value, input("password").value]).toEqual(["maria@example.test", ""]);
  });
});

describe("changing the password (#962)", () => {
  const page = (first = false) => createElement(ChangePasswordForm, { first, email: "kaisa@example.test", next: "/admin/orders?view=unpaid" });
  const fill = async (current = OLD, next = NEW) => { await type("currentPassword", current); await type("newPassword", next); };

  it.each(["", "Abcde1!", "Abcdef1!", "abcdefg1!", "ABCDEFG1!", "Abcdefgh!", "Abcdefg12", "Äbcdefg1", "ÄBCDEFG1a", "Abc def 1"])("ticks every rule exactly when the shop accepts the password: %j", (password) => {
    expect(PASSWORD_RULES.every(({ isMet }) => isMet(password))).toBe(PASSWORD_RULE.test(password));
  });

  it("saves only a password that meets every rule, then signs in again with the email filled in", async () => {
    await show(page(true));
    await fill(OLD, "NewSecret2");
    expect([...container.querySelectorAll("li")].map((rule) => rule.hasAttribute("data-met"))).toEqual([true, true, true, false]);
    expect(button("Save password")!.disabled).toBe(true);
    await type("newPassword", NEW);
    await click(button("Save password"));
    expect(sent).toEqual([{ method: "POST", path: "/api/auth/change-password", body: { currentPassword: OLD, newPassword: NEW } }]);
    // The address reaches logs and the browser's history, so the email is not in it.
    expect(router.push.mock.calls).toEqual([["/admin/login?next=%2Fadmin%2Forders%3Fview%3Dunpaid&changed=true"]]);

    await show(createElement(LoginForm, { next: "/admin", passwordChanged: true }));
    expect(text("[role=status]")).toContain("Password saved.");
    expect(input("email").value).toBe("kaisa@example.test");
    expect(document.activeElement).toBe(input("password"));
  });

  it("asks again for a wrong current password and keeps the new one", async () => {
    answer = () => json(401, { code: "UNAUTHORIZED", message: "Current password is incorrect", fieldErrors: { currentPassword: "Current password is incorrect" } });
    await show(page());
    await fill();
    await click(button("Change password"));
    expect(errorOf("currentPassword")).toBe("This is not your current password.");
    expect([input("currentPassword").value, input("newPassword").value]).toEqual(["", NEW]);
    expect(document.activeElement).toBe(input("currentPassword"));
    expect(container.querySelector("[role=alert] a")).toBeNull();
  });

  it.each([[true, "Save password", "first"], [false, "Change password", "current"]])("asks for another password when the new one is the old one (first: %s)", async (first, save, name) => {
    answer = () => json(422, { code: "VALIDATION_ERROR", message: "New password must differ from the current password", fieldErrors: { newPassword: "New password must differ from the current password" } });
    await show(page(first));
    await fill(OLD, OLD);
    await click(button(save));
    expect(errorOf("newPassword")).toBe(`This is your ${name} password. Choose another one.`);
    expect(input("newPassword").getAttribute("aria-describedby")).toContain("password-rules");
    expect(document.activeElement).toBe(input("newPassword"));
    expect(container.querySelector("[role=alert].ui-note")).toBeNull();
    await type("newPassword", NEW);
    expect(errorOf("newPassword")).toBeUndefined();
  });

  it("sends somebody whose sign-in ended to sign in again, with the old password", async () => {
    answer = () => json(401, { code: "UNAUTHORIZED", message: "Session expired" });
    await show(page());
    await fill();
    await click(button("Change password"));
    expect(text("[role=alert]")).toContain("Your password did not change.");
    expect(container.querySelector("[role=alert] a")!.getAttribute("href")).toBe("/admin/login?next=%2Fadmin%2Forders%3Fview%3Dunpaid");
  });

  it("does not claim that nothing changed when the first answer was lost", async () => {
    answer = () => "nothing";
    await show(page());
    await fill();
    await click(button("Change password"));
    expect(text("[role=alert]")).toContain("It is not known if the new password was saved.");
    // The password did change, and that ended the sign-in.
    answer = () => json(401, { code: "UNAUTHORIZED", message: "Session expired" });
    await click(button("Change password"));
    expect(text("[role=alert]")).toContain("Sign in with the new password.");
    expect(text("[role=alert]")).not.toContain("did not change");
  });
});

describe("my profile (#962)", () => {
  const mac = { id: "mac", userAgent: "Chrome on macOS", lastActivityAt: NOW };
  const android = { id: "android", userAgent: "Chrome on Android", lastActivityAt: "2026-12-29T11:25:00.000Z" };
  const iphone = { id: "iphone", userAgent: "Safari on iOS", lastActivityAt: "2026-12-29T11:10:00.000Z" };
  let devices: Array<typeof mac>;
  let change: (request: Sent) => Answer;
  const profile = createElement(MyProfile, { person: { displayName: "Maria", email: "maria@example.test", role: "MANAGER" } });
  const rows = () => [...container.querySelectorAll(".ui-profile-devices li strong")].map((name) => name.textContent);

  beforeEach(() => {
    devices = [android, mac];
    change = () => json(200, { data: {} });
    answer = (request) => request.method === "GET" ? json(200, { data: { currentSessionId: "mac", sessions: devices } }) : change(request);
  });

  it("saves the name, and the menu shows it", async () => {
    change = ({ body }) => json(200, { data: body! });
    await show(profile);
    expect(button("Save changes")!.getAttribute("aria-disabled")).toBe("true");
    await type("displayName", "  Maria Example ");
    await click(button("Save changes"));
    expect(changes()).toEqual([{ method: "PATCH", path: "/api/admin/profile", body: { displayName: "Maria Example" } }]);
    expect(text()).toContain("Name saved");
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(button("Save changes")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps a name that was not saved, and refuses one letter", async () => {
    await show(profile);
    await type("displayName", " M ");
    await click(button("Save changes"));
    expect(errorOf("displayName")).toBe("Write at least 2 letters.");
    expect(changes()).toEqual([]);
    change = () => "nothing";
    await type("displayName", "Mari");
    await click(button("Save changes"));
    expect(text("[role=alert]")).toContain("It is not known if your name was saved.");
    expect(input("displayName").value).toBe("Mari");
    expect(button("Save changes")!.getAttribute("aria-disabled")).toBe("false");
  });

  it("asks before a new name is lost", async () => {
    await show(profile);
    await type("displayName", "Mari");
    await click(container.querySelector("a[href='/admin/change-password']"));
    expect(text("[role=dialog]")).toContain("1 change will be lost: Name, Mari.");
    await click(button("Leave and lose it"));
    expect(router.replace.mock.calls).toEqual([["/admin/change-password"]]);
    expect(changes()).toEqual([]);
  });

  it("shows this device first and signs out exactly the other one", async () => {
    await show(profile);
    expect(rows()).toEqual(["Mac, Chrome", "Android phone, Chrome"]);
    await click(button("Sign out the other device"));
    expect(text("[role=alertdialog]")).toContain("Android phone, Chrome. Last active today, 13.25.");
    change = () => { devices = [mac]; return json(200, { data: {} }); };
    await click(button("Sign it out"));
    expect(changes()).toEqual([{ method: "DELETE", path: "/api/auth/session", body: { scope: "single", sessionId: "android" } }]);
    expect(rows()).toEqual(["Mac, Chrome"]);
    expect(text()).toContain("The Android phone is signed out");
    expect(button("Sign out the other device")).toBeUndefined();
  });

  it("with several others signs out one of them or all of them", async () => {
    devices = [mac, android, iphone];
    await show(profile);
    await click(button("Sign out the iPhone, last active today, 13.10"));
    change = () => { devices = [mac, android, { ...iphone, id: "ipad", userAgent: "Safari on iPadOS" }]; return json(200, { data: {} }); };
    await click(button("Sign it out"));
    await click(button("Sign out all other devices"));
    change = () => { devices = [mac]; return json(200, { data: {} }); };
    await click(button("Sign them out"));
    expect(changes().map(({ body }) => body)).toEqual([{ scope: "single", sessionId: "iphone" }, { scope: "others" }]);
    expect(rows()).toEqual(["Mac, Chrome"]);
  });

  it.each<[string, () => Answer, string]>([
    ["it had ended already", () => json(404, { code: "NOT_FOUND", message: "Session not found" }), "The Android phone was signed out already"],
    ["no answer came", () => "nothing", "It is not known if the Android phone was signed out."],
  ])("says so when %s, and loads the list again", async (_name, response, shown) => {
    await show(profile);
    await click(button("Sign out the other device"));
    change = response;
    await click(button("Sign it out"));
    expect(text()).toContain(shown);
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    expect(sent.at(-1)!.method).toBe("GET");
  });

  it("offers to load the devices again", async () => {
    const working = answer;
    answer = () => json(500, { message: "No" });
    await show(profile);
    expect(text("[role=alert]")).toContain("Your devices did not load.");
    answer = working;
    await click(button("Try again"));
    expect(rows()).toHaveLength(2);
  });

  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", "iPhone, Safari"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", "Windows computer, Edge"],
    ["", "Unknown device"],
    ["curl/8.7.1", "Unknown device"],
  ])("names a device from what the server says about it: %s", (userAgent, label) => {
    expect(deviceOf(normalizeUserAgent(userAgent)).label).toBe(label);
  });
});

describe("the end of a sign-in (#962)", () => {
  const after = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
  const session = (idle: number, absolute: number) => {
    const end = Math.min(idle, absolute);
    return json(200, { data: { mechanism: "better_auth", currentSessionId: "s1", serverNow: new Date().toISOString(), idleExpiresAt: after(idle), absoluteExpiresAt: after(absolute), effectiveExpiresAt: after(end), expiryReason: null, remainingSeconds: end * 60, warning: false } });
  };
  const open = async () => { window.history.replaceState(null, "", "/admin/orders?view=unpaid"); await show(createElement(SessionGuard)); };
  const ask = () => container.querySelector("[role=alertdialog]");
  const escape = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

  it("warns 5 minutes before, and staying asks the shop for more time", async () => {
    answer = ({ method }) => method === "POST" ? session(65, 300) : session(6, 300);
    await open();
    expect(ask()).toBeNull();
    await settle(61_000);
    expect(text("[role=alertdialog]")).toContain("4:59");
    await click(button("Stay signed in"));
    expect(changes().map(({ method, path }) => [method, path])).toEqual([["POST", "/api/auth/session"]]);
    expect(ask()).toBeNull();
  });

  it("signs out on a slow click, which starts with pressing the mouse", async () => {
    answer = ({ method }) => method === "POST" ? session(60, 300) : session(4, 300);
    await open();
    await act(async () => { button("Sign out")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    await settle(500);
    await click(button("Sign out"));
    expect(changes().map(({ method, body }) => [method, body])).toEqual([["DELETE", { scope: "current" }]]);
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
  });

  it("says that signing out runs, sends it once, and leaves only after the answer (#1121)", async () => {
    let confirm!: (response: Response) => void;
    answer = ({ method }) => method === "DELETE" ? new Promise((resolve) => { confirm = resolve; }) : session(4, 300);
    await open();
    await click(button("Sign out"));
    expect(button("Signing out…")!.getAttribute("aria-disabled")).toBe("true");
    await click(button("Signing out…"));
    await click(button("Stay signed in"));
    await escape();
    expect(changes().map(({ method }) => method)).toEqual(["DELETE"]);
    expect(router.push).not.toHaveBeenCalled();
    await act(async () => confirm(json(200, { data: {} })));
    await settle();
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
    expect(ask()).toBeNull();
  });

  it.each<[string, () => Answer, string]>([
    ["no connection", () => "nothing", "it is not known if you were signed out"],
    ["a server error", () => json(500, { code: "INTERNAL_ERROR" }), "The shop could not sign you out."],
  ])("stays after %s, says so, and can try again (#1121)", async (_name, failing, reason) => {
    let signOut = failing;
    answer = ({ method }) => method === "DELETE" ? signOut() : session(4, 300);
    await open();
    await click(button("Sign out"));
    expect(router.push).not.toHaveBeenCalled();
    expect(text("[role=alertdialog]")).toContain("You may still be signed in");
    expect(text("[role=alertdialog]")).toContain(reason);
    expect(document.activeElement).toBe(button("Try again"));
    await click(button("Not now"));
    expect(text("[role=alertdialog]")).toContain("You will be signed out soon");
    await click(button("Sign out"));
    signOut = () => json(200, { data: {} });
    await click(button("Try again"));
    expect(router.push.mock.calls).toEqual([["/admin/login"]]);
  });

  it("keeps saying that signing out runs when another window gives more time (#1121)", async () => {
    answer = ({ method }) => method === "DELETE" ? new Promise(() => {}) : session(4, 300);
    await open();
    await click(button("Sign out"));
    answer = () => session(60, 300);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(button("Signing out…")).toBeDefined();
  });

  it("covers the page when the time runs out after a failed sign-out (#1121)", async () => {
    answer = ({ method }) => method === "DELETE" ? "nothing" : session(1, 300);
    await open();
    await click(button("Sign out"));
    await settle(60_000);
    expect(text("[role=alertdialog]")).toContain("You have been signed out");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("does not offer to stay at the 8-hour limit, and asks only once", async () => {
    answer = () => session(50, 4);
    await open();
    expect(text("[role=alertdialog]")).toContain("you signed in 8 hours ago");
    expect(button("Stay signed in")).toBeUndefined();
    await click(button("Finish my work"));
    await settle(60_000);
    expect(ask()).toBeNull();
    await settle(180_000);
    expect(text("[role=alertdialog]")).toContain("It happens 8 hours after you sign in.");
  });

  it("covers the page once the sign-in has ended, and signing in returns to it", async () => {
    answer = () => session(1, 300);
    await open();
    await settle(60_000);
    expect(text("[role=alertdialog]")).toContain("It happens after an hour without activity.");
    await escape();
    expect(ask()).not.toBeNull();
    expect(router.push).not.toHaveBeenCalled();
    await click(button("Sign in again"));
    expect(router.push.mock.calls).toEqual([["/admin/login?next=%2Fadmin%2Forders%3Fview%3Dunpaid"]]);
  });

  it("says so when somebody else ended it", async () => {
    answer = () => session(50, 300);
    await open();
    answer = () => json(401, { code: "UNAUTHORIZED", message: "Session expired" });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(text("[role=alertdialog]")).toContain("somebody ended your sign-in");
  });
});
