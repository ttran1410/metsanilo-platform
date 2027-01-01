// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

import { draftAccess, lastSeen, PERMISSION_GROUPS, permissionsOf, setPermission, type Actor, type UserPermissions, type UserRow } from "@/app/admin/users/user-access";
import { UsersWorkspace } from "@/app/admin/users/users-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { defaultPermissionsForRole, PERMISSIONS, permissionLabel, resolveUserPermissions, type Permission, type Role } from "@/lib/permissions";

const STAFF = defaultPermissionsForRole("STAFF");
const person = (id: string, displayName: string, role: Role = "STAFF", overrides: Array<{ permission: Permission; granted: boolean }> = [], values: Partial<UserRow> = {}): UserRow => ({
  id, displayName, email: `${id}@example.test`, role, active: true, mustChangePassword: false, temporaryPasswordExpiresAt: null, lastSeenAt: null, ...resolveUserPermissions(role, overrides), ...values,
});
const pekka = person("pekka", "Pekka Example", "STAFF", [{ permission: "orders.refund", granted: true }, { permission: "customers.write", granted: false }]);
const maria = person("maria", "Maria Example", "MANAGER");
const everything: UserPermissions = { canManage: true, canAssign: true, canResetPasswords: true, canReadPermissions: true, canReadAudit: true };
const admin: Actor = { id: "admin", role: "ADMIN", permissions: [...PERMISSIONS] };
const manager: Actor = { id: "maria", role: "MANAGER", permissions: defaultPermissionsForRole("MANAGER") };

let container: HTMLDivElement;
let root: Root;
let users: UserRow[];
let phone: boolean;
let sent: Array<{ method: string; path: string; body: unknown }>;
let refuse: (attempt: number) => { status: number; body: object } | null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-29T12:00:00.000Z") });
  phone = false;
  sent = [];
  users = [pekka, maria];
  refuse = () => null;
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("test:address")); });
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input), "http://localhost");
    if (init?.method) {
      sent.push({ method: init.method, path: pathname.replace("/api/admin/users", ""), body: init.body ? JSON.parse(String(init.body)) : undefined });
      const refusal = refuse(sent.length);
      return refusal ? Response.json(refusal.body, { status: refusal.status }) : Response.json({ data: { temporaryPassword: "FromTheServer-9" } });
    }
    if (pathname === "/api/admin/users") return Response.json({ data: { items: users, total: users.length, counts: { all: 7, active: 5, suspended: 2 } } });
    const found = users.find(({ id }) => pathname.endsWith(`/${id}`));
    if (!found) return Response.json({ code: "NOT_FOUND", message: "User not found" }, { status: 404 });
    const { permissions, customOverrides, ...user } = found;
    return Response.json({ data: { user, permissions, customOverrides } });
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

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function show(address = "?open=pekka", { actor = admin, permissions = {} }: { actor?: Actor; permissions?: Partial<UserPermissions> } = {}) {
  window.history.replaceState(null, "", `/admin/users${address}`);
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(UsersWorkspace, { actor, permissions: { ...everything, ...permissions } }), createElement(AdminToastRegion))));
  await settle();
}
const text = (selector: string) => shownText(container.querySelector(selector)!) ?? "";
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()); await settle(); };
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
const dialog = () => container.querySelector("[aria-modal=true]")!;
const submit = () => click(dialog().querySelector("[type=submit]"));
const box = (permission: Permission) => [...container.querySelectorAll("aside li label")].find((label) => label.textContent!.replace("Sensitive", "") === permissionLabel(permission))!.querySelector("input")!;
const role = () => container.querySelector<HTMLSelectElement>("aside select");
const choose = (value: Role) => act(async () => { role()!.value = value; role()!.dispatchEvent(new Event("change", { bubbles: true })); });
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (label: string) => document.getElementById([...dialog().querySelectorAll("label")].find((element) => element.textContent === label)!.htmlFor) as HTMLInputElement;
const sentPermissions = (index: number) => (sent[index].body as { permissions: string[] }).permissions.toSorted();

describe("the list of users (#958)", () => {
  it("shows role, state and last seen, with counts of the whole shop", async () => {
    users = [person("a", "Aino", "ADMIN", [], { lastSeenAt: "2026-12-29T11:55:00.000Z" }), person("b", "Ben", "STAFF", [], { active: false, lastSeenAt: "2026-12-21T10:00:00.000Z" })];
    await show("");
    expect([...container.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].slice(0, 4).map((cell) => cell.textContent))).toEqual([["Ainoa@example.test", "Admin", "Active", "Now"], ["Benb@example.test", "Staff", "Suspended", "21 Dec"]]);
    expect([...container.querySelectorAll(".ui-list-views button")].map((view) => view.textContent)).toEqual(["All7", "Active5", "Suspended2"]);
  });

  it("asks the server for one state and role", async () => {
    await show("?view=suspended&role=MANAGER");
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toBe("/api/admin/users?q=&page=1&pageSize=25&status=suspended&role=MANAGER");
  });

  it.each([
    ["ten minutes ago", "2026-12-29T11:50:00.000Z", false, "Today"],
    ["just after midnight in Finland", "2026-12-28T22:05:00.000Z", false, "Today"],
    ["just before midnight in Finland", "2026-12-28T21:55:00.000Z", false, "28 Dec"],
    ["another year", "2025-12-29T12:00:00.000Z", false, "29 Dec 2025"],
    ["never, with the first password", null, true, "Never"],
    ["not written down, for somebody with an own password", null, false, "Not known"],
  ])("says when somebody was last seen: %s", (_name, lastSeenAt, mustChangePassword, shown) => {
    expect(lastSeen({ lastSeenAt, mustChangePassword }, new Date("2026-12-29T12:00:00.000Z"))).toBe(shown);
  });

  it("never shows somebody else when the open person is not on the page (#797)", async () => {
    users = [maria];
    await show("?open=pekka");
    expect(text("aside")).toContain("This user does not exist");
    expect(text("aside")).not.toContain("Maria");
  });
});

describe("role and permissions of one person (#958)", () => {
  it("lists every permission the server accepts exactly once, each with its own label (#604 B2)", () => {
    expect(PERMISSION_GROUPS.flatMap((group) => group.permissions).toSorted()).toEqual([...PERMISSIONS].toSorted());
    expect(new Set(PERMISSIONS.map(permissionLabel)).size).toBe(PERMISSIONS.length);
    for (const permission of PERMISSIONS) expect(permissionLabel(permission), permission).not.toBe(permission.replaceAll(".", " "));
  });

  it("shows how the person differs from the role", async () => {
    await show();
    expect(text("aside")).toContain("2 differ from Staff");
    expect([...container.querySelectorAll("aside summary small")].map((small) => small.textContent)).toEqual([`${permissionLabel("orders.refund")}, added`, `${permissionLabel("customers.write")}, removed`]);
  });

  it("saves everything in one request, with what the page was loaded with", async () => {
    await show();
    expect(button("Save permissions")!.disabled).toBe(true);
    await click(box("customers.write"));
    await click(box("orders.create"));
    expect(text("aside footer")).toContain("Saving signs Pekka out.");
    await click(button("Save permissions"));
    expect(sent).toMatchObject([{ method: "PUT", path: "/pekka/access", body: { role: "STAFF", expected: { role: "STAFF", permissions: pekka.permissions } } }]);
    expect(sentPermissions(0)).toEqual([...STAFF.filter((permission) => permission !== "orders.create"), "orders.refund"].toSorted());
    expect(text(".ui-toast-region")).toContain("Saved. Pekka signs in again to use it");
  });

  it("has nothing to save after a change is taken back", async () => {
    await show();
    await click(box("orders.create"));
    await click(box("orders.create"));
    expect(button("Save permissions")!.disabled).toBe(true);
  });

  it("keeps the chosen differences while another role is tried", async () => {
    await show();
    await choose("ADMIN");
    expect(text("aside")).toContain("An admin may do everything");
    expect(box("orders.refund").disabled).toBe(true);
    await choose("CONTENT_CREATOR");
    expect([box("orders.refund").checked, box("orders.read").checked]).toEqual([true, false]);
    await choose("STAFF");
    expect(button("Save permissions")!.disabled).toBe(true);
  });

  it("takes away a right that the new role brings", () => {
    const permissions = permissionsOf(setPermission(draftAccess(pekka, { role: "MANAGER" }), "orders.refund", false));
    expect(permissions).not.toContain("orders.refund");
    expect(permissions).toContain("orders.pricing");
  });

  it("keeps my change on top of somebody else's after a conflict", async () => {
    await show();
    await click(box("orders.create"));
    refuse = (attempt) => attempt === 1 ? { status: 409, body: { code: "STALE_VERSION", message: "Changed", correlationId: "stale-7f3a" } } : null;
    users = [person("pekka", "Pekka Example", "STAFF", [{ permission: "reviews.moderate", granted: true }]), maria];
    await click(button("Save permissions"));
    expect(text("aside [role=alert]")).toContain("Somebody else changed this person.");
    expect(text("aside [role=alert] details")).toContain("Support ID stale-7f3a");
    expect([box("orders.create").checked, box("reviews.moderate").checked, box("orders.refund").checked, box("customers.write").checked]).toEqual([false, true, false, true]);
    await click(button("Save permissions"));
    expect(sent[1].body).toMatchObject({ expected: { role: "STAFF", permissions: users[0].permissions } });
    expect(sentPermissions(1)).toEqual([...STAFF.filter((permission) => permission !== "orders.create"), "reviews.moderate"].toSorted());
  });

  it("says that the result is not known when the answer is lost, and keeps the change", async () => {
    await show();
    await click(box("orders.create"));
    refuse = () => ({ status: 502, body: {} });
    await click(button("Save permissions"));
    expect(text("aside [role=alert]")).toContain("It is not known if the change was saved.");
    expect(box("orders.create").checked).toBe(false);
  });

  it.each([[500, "INTERNAL_ERROR"], [409, "LAST_ADMIN"]])("keeps the support ID of a failed save under Details (%s) (#1115)", async (status, code) => {
    await show();
    await click(box("orders.create"));
    refuse = () => ({ status, body: { code, message: "Refused.", correlationId: "users-7f3a" } });
    await click(button("Save permissions"));
    expect(container.querySelector("aside [role=alert] details")?.textContent).toContain("Support ID users-7f3a");
  });

  it("asks an admin about older differences, again when they changed meanwhile", async () => {
    const review = (updatedAt: string) => ({ fromRole: "STAFF", rows: [{ id: "old", permission: "orders.refund", granted: true, updatedAt }] });
    await show();
    await choose("CONTENT_CREATOR");
    refuse = (attempt) => attempt < 3 ? { status: 409, body: { code: "PERMISSION_REVIEW_REQUIRED", message: "Review", detail: review(String(attempt)) } } : null;
    await click(button("Save role"));
    expect(text("[aria-modal=true] li")).toBe(`${permissionLabel("orders.refund")}Added`);
    await submit();
    await submit();
    expect(sent.map(({ body }) => (body as { permissionReview?: unknown }).permissionReview)).toEqual([undefined, review("1"), review("2")]);
    expect(dialog()).toBeNull();
  });

  it("lets nobody but an admin confirm older differences", async () => {
    await show("?open=pekka", { actor: manager });
    await choose("CONTENT_CREATOR");
    refuse = () => ({ status: 409, body: { code: "PERMISSION_REVIEW_REQUIRED", message: "Review", detail: { fromRole: "STAFF", rows: [] } } });
    await click(button("Save role"));
    expect(text("[aria-modal=true]")).toContain("Only an admin can save this.");
    expect(dialog().querySelector("[type=submit]")).toBeNull();
  });

  it("asks before unsaved changes are left, and keeps them on staying", async () => {
    await show();
    await click(box("orders.create"));
    await click(container.querySelector('[data-row="maria"]'));
    expect(text("[aria-modal=true]")).toBe("Leave without saving?1 change will be lost: Permissions.Leave and lose itStay hereSave and leave");
    await click(button("Stay here"));
    expect(text("aside h2")).toBe("Pekka Example");
    expect(box("orders.create").checked).toBe(false);
    // A tick box has no use for Escape, so it leaves the panel from there too.
    await act(async () => { box("orders.create").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await click(button("Stay here"));
    await click(container.querySelector('[data-row="maria"]'));
    await click(button("Leave and lose it"));
    expect(text("aside h2")).toBe("Maria Example");
    expect(button("Save permissions")!.disabled).toBe(true);
    expect(sent).toEqual([]);
  });

  it("saves and leaves from the question, and stays when the save is refused (#1110)", async () => {
    await show();
    await choose("CONTENT_CREATOR");
    refuse = (attempt) => attempt === 1 ? { status: 403, body: { code: "FORBIDDEN", message: "Not allowed" } } : null;
    await click(container.querySelector('[data-row="maria"]'));
    expect(text("[aria-modal=true] p")).toBe("1 change will be lost: Role, Content creator.");
    await submit();
    expect(dialog()).toBeNull();
    expect(text("aside h2")).toBe("Pekka Example");
    expect(text("aside [role=alert]")).toContain("Not saved.");
    expect(role()!.value).toBe("CONTENT_CREATOR");

    await click(container.querySelector('[data-row="maria"]'));
    await submit();
    expect(sent).toHaveLength(2);
    expect(text("aside h2")).toBe("Maria Example");
    expect(dialog()).toBeNull();
  });

  it("asks about older differences alone when saving from the question brings them up (#1110)", async () => {
    await show();
    await choose("CONTENT_CREATOR");
    refuse = () => ({ status: 409, body: { code: "PERMISSION_REVIEW_REQUIRED", message: "Review", detail: { fromRole: "STAFF", rows: [] } } });
    await click(container.querySelector('[data-row="maria"]'));
    await submit();
    expect([...container.querySelectorAll("[aria-modal=true] h2")].map((title) => title.textContent)).toEqual(["Check older differences first"]);
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(text("aside h2")).toBe("Pekka Example");
  });
});

describe("what a person may do here", () => {
  const steps = () => [...container.querySelectorAll("aside button")].map((element) => shownText(element) ?? "").filter((name) => /password|name|Sign out|Suspend|Save/.test(name));

  it.each([
    ["another manager, for a manager", { ...manager, id: "m2" }, "Only an admin can change this person.", []],
    ["a manager, for a worker who may manage users (#1488)", { id: "helper", role: "STAFF" as const, permissions: [...PERMISSIONS] }, "Only an admin can change this person.", []],
    ["yourself", manager, "Nobody changes their own role or permissions.", ["Change the name"]],
  ])("offers no change of %s (#604 B3)", async (_name, actor, reason, offered) => {
    await show("?open=maria", { actor });
    expect(text("aside")).toContain(reason);
    expect(role()).toBeNull();
    expect(box("orders.read").disabled).toBe(true);
    expect(steps()).toEqual(offered);
  });

  it("gives a manager only the roles a manager may give", async () => {
    await show("?open=pekka", { actor: manager });
    expect([...role()!.options].map(({ value }) => value)).toEqual(["STAFF", "CONTENT_CREATOR"]);
    await click(button("Add user"));
    expect(dialog().querySelectorAll("input[type=radio]")).toHaveLength(2);
  });

  it("lets a manager tick only what the manager has, and keeps what the person has already (#1488)", async () => {
    users = [person("pekka", "Pekka Example", "STAFF", [{ permission: "audit.export", granted: true }]), maria];
    await show("?open=pekka", { actor: manager });
    expect(text("aside")).toContain("You can only give permissions that you have yourself.");
    expect(box("orders.delete").disabled).toBe(true);
    expect(box("orders.refund").disabled).toBe(false);
    await click(box("audit.export"));
    expect(box("audit.export").checked).toBe(false);
    expect(box("audit.export").disabled).toBe(false);
    await show("?open=pekka");
    expect(box("orders.delete").disabled).toBe(false);
    expect(text("aside")).not.toContain("You can only give permissions");
  });

  it("offers no new password for a person who has more rights, and says who can (#1492)", async () => {
    users = [pekka, person("olli", "Olli Example", "STAFF", [{ permission: "orders.delete", granted: true }])];
    const reason = "Olli may do more than you. Ask an admin for a new password.";
    await show("?open=olli", { actor: manager });
    expect(button("New first password")).toBeUndefined();
    expect(text("aside")).toContain(reason);
    await show("?open=olli");
    expect(button("New first password")).toBeDefined();
    expect(text("aside")).not.toContain(reason);
    await show("?open=pekka", { actor: manager });
    expect(button("New first password")).toBeDefined();
    expect(text("aside")).not.toContain("may do more than you");
  });

  it("offers only the roles whose permissions the actor has (#1488)", async () => {
    await show("?open=pekka", { actor: { ...manager, permissions: manager.permissions.filter((permission) => permission !== "theme.manage") } });
    expect([...role()!.options].map(({ value }) => value)).toEqual(["STAFF"]);
    await click(button("Add user"));
    expect(dialog().querySelectorAll("input[type=radio]")).toHaveLength(1);
    await show("?open=pekka", { actor: { ...manager, permissions: ["shop_users.manage"] } });
    expect(button("Add user")).toBeUndefined();
    expect(button("Same as Staff")).toBeUndefined();
  });

  it("only reads without permissions to change, and hides the permissions without shop_permissions.read (C9)", async () => {
    const none = { canManage: false, canAssign: false, canResetPasswords: false, canReadAudit: false };
    await show("?open=pekka", { permissions: none });
    expect(text(".ui-list-notice")).toContain("You can look, but not change users.");
    expect(steps()).toEqual([]);
    expect(button("Add user")).toBeUndefined();
    expect(container.querySelector("aside a")).toBeNull();
    await show("?open=pekka", { permissions: { ...none, canReadPermissions: false } });
    expect(container.querySelector("aside details")).toBeNull();
  });

  it("changes only the role without the permission to change permissions", async () => {
    await show("?open=pekka", { permissions: { canAssign: false } });
    expect(box("orders.read").disabled).toBe(true);
    await choose("MANAGER");
    await click(button("Save role"));
    expect(sent).toEqual([{ method: "PATCH", path: "/pekka", body: { action: "role", role: "MANAGER" } }]);
  });
});

describe("starting and leaving", () => {
  it("creates an account and shows the server's password once (#965)", async () => {
    await show("");
    await click(button("Add user"));
    await submit();
    expect([...dialog().querySelectorAll("[role=alert]")].map((error) => error.textContent)).toEqual(["Write a name of at least 2 letters.", "Write a whole address, such as name@example.com."]);
    expect(sent).toEqual([]);
    await type(field("Name"), " Kaisa Example ");
    await type(field("Email"), "Kaisa@Example.test");
    await submit();
    expect(sent).toEqual([{ method: "POST", path: "", body: { displayName: "Kaisa Example", email: "kaisa@example.test", role: "STAFF" } }]);
    expect(text("[aria-modal=true] h2")).toBe("Kaisa Example can sign in");
    // Only its buttons close it, because the password cannot be shown again (#1110).
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await act(async () => { dialog().parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
    expect(field("First password").value).toBe("FromTheServer-9");
    await click(button("I have saved it"));
    expect(container.innerHTML).not.toContain("FromTheServer-9");
  });

  it("says who has the email already, until it is changed", async () => {
    refuse = () => ({ status: 409, body: { code: "CONFLICT", message: "Exists", detail: { displayName: "Pekka Example" } } });
    await show("");
    await click(button("Add user"));
    await type(field("Name"), "Kaisa Example");
    await type(field("Email"), "pekka@example.test");
    await submit();
    expect(text("[aria-modal=true] [role=alert]")).toBe("Pekka Example already uses this email.");
    await type(field("Email"), "kaisa@example.test");
    expect(dialog().querySelector("[role=alert]")).toBeNull();
    expect(field("Name").value).toBe("Kaisa Example");
  });

  it("says what suspending does before it suspends", async () => {
    await show();
    await click(button("Suspend"));
    expect(text("[aria-modal=true]")).toContain("Pekka is signed out everywhere and cannot sign in.");
    await click(button("Keep active"));
    expect(sent).toEqual([]);
    await click(button("Suspend"));
    await click(button("Suspend account"));
    expect(sent).toEqual([{ method: "PATCH", path: "/pekka", body: { action: "active", active: false } }]);
    expect(text(".ui-toast-region")).toContain("Pekka Example is suspended");
  });

  it("offers a suspended person activation, and no new password", async () => {
    users = [{ ...pekka, active: false }];
    await show();
    expect(button("New first password")).toBeUndefined();
    await click(button("Activate"));
    expect(sent).toEqual([{ method: "PATCH", path: "/pekka", body: { action: "active", active: true } }]);
  });

  it("gives a new first password from the panel", async () => {
    await show();
    await click(button("New first password"));
    await click(button("Make a password"));
    expect(sent).toEqual([{ method: "POST", path: "/pekka/password", body: undefined }]);
    expect(field("First password").value).toBe("FromTheServer-9");
  });

  it.each([
    ["2026-12-29T12:00:00.000Z", "The first password has expired."],
    ["2026-12-30T12:05:00.000Z", "The first one works until 30 Dec, 14.05."],
  ])("says until when the first password works: %s", async (temporaryPasswordExpiresAt, shown) => {
    users = [{ ...pekka, mustChangePassword: true, temporaryPasswordExpiresAt }];
    await show();
    expect(text("aside")).toContain(shown);
  });

  it("shows in the panel why a step from the row menu was refused", async () => {
    refuse = () => ({ status: 403, body: { code: "FORBIDDEN", message: "Not allowed" } });
    await show("");
    await click(button("More actions for Pekka Example"));
    await click([...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent === "Sign out everywhere"));
    await click(button("Sign out"));
    expect(text("aside h2")).toBe("Pekka Example");
    expect(text("aside [role=alert]")).toBe("Not signed out. Not allowed");
  });

  it("changes the name in a dialog that takes the focus and closes with Escape (#810)", async () => {
    await show();
    button("Change the name")!.focus();
    await click(button("Change the name"));
    expect(dialog().getAttribute("role")).toBe("dialog");
    expect(document.activeElement).toBe(field("Name"));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("Change the name"));
    await click(button("Change the name"));
    await type(field("Name"), "Pekka Uusi");
    await submit();
    expect(sent).toEqual([{ method: "PATCH", path: "/pekka", body: { action: "update", displayName: "Pekka Uusi" } }]);
  });

  it("has New, short for New user, in the header of a phone (#1117)", async () => {
    phone = true;
    await show("");
    expect(document.querySelector(".ui-header-new > span > span")?.textContent).toBe(" user");
    expect(button("New user")).toBeDefined();
    expect(button("Add user")).toBeUndefined();
  });

  it("has every step of the panel on a phone", async () => {
    phone = true;
    await show();
    expect(["New first password", "Change the name", "Sign out everywhere", "Suspend account", "Save permissions"].filter((name) => !button(name))).toEqual([]);
  });
});
