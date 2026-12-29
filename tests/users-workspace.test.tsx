// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: vi.fn() }),
}));

import { PERMISSION_GROUPS, UsersWorkspace, type UserRow, type UsersPage } from "@/app/admin/users/users-workspace";
import { PERMISSIONS, permissionLabel } from "@/lib/permissions";
import { UserQueryLoader } from "@/app/admin/users/list/query-loader";

function user(id: string, displayName: string): UserRow {
  return { id, displayName, email: `${id}@example.test`, role: "STAFF", permissions: [] };
}

function page(items: UserRow[], overrides: Partial<UsersPage> = {}): UsersPage {
  return { items, total: items.length, page: 1, pageSize: 20, totalPages: 1, hasNextPage: false, ...overrides };
}

describe("Users workspace query results", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    navigation.params = new URLSearchParams();
    window.history.replaceState(null, "", "/admin/users");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { sessions: [], audit: [] } })));
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("explains unconditional ADMIN access without offering permission overrides", async () => {
    await act(async () => root.render(createElement(UsersWorkspace, {
      usersPage: page([{ ...user("admin", "Administrator"), role: "ADMIN" }]),
      actorRole: "ADMIN", actorId: "other-admin", canManageUsers: true,
      canAssignPermissions: true, canResetPasswords: true, onRefreshUsers: async () => {},
    })));
    expect(container.textContent).toContain("ADMIN always has full access");
    expect(container.textContent).not.toContain("Reset overrides");
    expect([...container.querySelectorAll("button")].filter((button) => ["Add", "Remove"].includes(button.textContent ?? ""))).toHaveLength(0);
  });

  it("dates an audit entry from the night by the shop's clock (#987)", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { sessions: [], audit: [{ id: "a1", action: "user.updated", actor: "Admin", createdAt: "2026-12-28T23:30:00.000Z" }] } })));
    await act(async () => root.render(createElement(UsersWorkspace, {
      usersPage: page([user("staff", "Staff Member")]), actorRole: "ADMIN", actorId: "admin",
      canManageUsers: true, canAssignPermissions: true, canResetPasswords: true, onRefreshUsers: async () => {},
    })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain("By: Admin2026-12-29");
  });

  it.each([
    ["winter", "2026-12-28T23:40:00.000Z", "Joined 2026-12-29"],
    ["summer", "2026-07-14T21:40:00.000Z", "Joined 2026-07-15"],
    ["no known date", undefined, "Joined Earlier"],
  ])("dates when a user joined by the shop's clock: %s (#1013)", async (_name, createdAt, joined) => {
    await act(async () => root.render(createElement(UsersWorkspace, {
      usersPage: page([{ ...user("staff", "Staff Member"), createdAt }]), actorRole: "ADMIN", actorId: "admin",
      canManageUsers: true, canAssignPermissions: true, canResetPasswords: true, onRefreshUsers: async () => {},
    })));
    expect(container.textContent).toContain(joined);
  });

  it("hides profile, password, and suspend actions a manager can't take on another manager (#604 B3)", async () => {
    const labels = (): string[] => [...container.querySelectorAll("button, [role=menuitem]")].map((element) => element.textContent?.trim() ?? "");
    const render = (target: UserRow) => act(async () => root.render(createElement(UsersWorkspace, {
      usersPage: page([target]), actorRole: "MANAGER", actorId: "manager",
      canManageUsers: true, canAssignPermissions: true, canResetPasswords: true, onRefreshUsers: async () => {},
    })));
    await render({ ...user("manager-2", "Other Manager"), role: "MANAGER" });
    expect(labels()).not.toContain("Edit profile and role");
    expect(labels()).not.toContain("Reset password");
    expect(labels().filter((label) => /^(Suspend|Activate)/.test(label))).toHaveLength(0);
    await render(user("staff", "Staff Member"));
    expect(labels()).toContain("Edit profile and role");
    expect(labels()).toContain("Reset password");
  });

  it.each(["ADMIN", "MANAGER"] as const)("shows legacy review to %s and requires fresh ADMIN confirmation when rows change", async (actorRole) => {
    let attempts = 0;
    const submitted: unknown[] = [];
    const snapshot = (updatedAt: string) => ({ fromRole: "STAFF", rows: [{ id: "legacy", permission: "reviews.feature", granted: true, updatedAt }] });
    vi.mocked(fetch).mockImplementation(async (_path, init) => {
      if (init?.method !== "PATCH") return new Response(JSON.stringify({ data: { sessions: [], audit: [] } }));
      submitted.push(JSON.parse(String(init.body)));
      attempts++;
      return attempts < 3 ? new Response(JSON.stringify({ code: "PERMISSION_REVIEW_REQUIRED", detail: snapshot(attempts === 1 ? "old" : "new") }), { status: 409 }) : new Response(JSON.stringify({ data: {} }));
    });
    await act(async () => root.render(createElement(UsersWorkspace, {
      usersPage: page([user("member", "Legacy Member")]), actorRole, actorId: "actor",
      canManageUsers: true, canAssignPermissions: true, canResetPasswords: false, onRefreshUsers: async () => {},
    })));
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Edit profile and role"))!.click());
    const role = container.querySelector<HTMLSelectElement>('select[name="role"]')!;
    role.value = "CONTENT_CREATOR";
    await act(async () => role.dispatchEvent(new Event("change", { bubbles: true })));
    const submit = () => act(async () => { role.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await submit();
    expect(container.textContent).toContain("reviews.feature: Granted");
    if (actorRole === "MANAGER") {
      expect(container.querySelector('[name="confirmPermissions"]')).toBeNull();
      expect([...container.querySelectorAll("button")].find((button) => button.textContent === "Save profile")?.disabled).toBe(true);
      return;
    }
    let checkbox = container.querySelector<HTMLInputElement>('[name="confirmPermissions"]')!;
    expect(checkbox.required).toBe(true);
    checkbox.checked = true;
    await submit();
    checkbox = container.querySelector<HTMLInputElement>('[name="confirmPermissions"]')!;
    expect(checkbox.checked).toBe(false);
    checkbox.checked = true;
    await submit();
    expect(submitted).toEqual([
      { action: "update", displayName: "Legacy Member", role: "CONTENT_CREATOR" },
      { action: "update", displayName: "Legacy Member", role: "CONTENT_CREATOR", permissionReview: snapshot("old") },
      { action: "update", displayName: "Legacy Member", role: "CONTENT_CREATOR", permissionReview: snapshot("new") },
    ]);
    expect(container.querySelector('input[name="displayName"]')).toBeNull();
  });

  it("accepts successive roster results without closing an open profile editor", async () => {
    const props = { canManageUsers: true, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([user("alpha", "Alpha Member")]) })));
    const edit = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Edit profile and role"));
    expect(edit).toBeDefined();
    await act(async () => edit!.click());
    expect(container.querySelector("input[name=displayName]")).not.toBeNull();

    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([user("beta", "Beta Member")]) })));

    const roster = container.querySelector("aside");
    expect(roster?.textContent).toContain("Beta Member");
    expect(roster?.textContent).not.toContain("Alpha Member");
    expect(container.querySelector<HTMLInputElement>("input[name=displayName]")?.value).toBe("Alpha Member");
  });

  it("refreshes the loader-owned roster after saving a profile", async () => {
    vi.useFakeTimers();
    let displayName = "Original Member";
    vi.mocked(fetch).mockImplementation(async (path, init) => {
      if (init?.method === "PATCH") displayName = JSON.parse(String(init.body)).displayName;
      const data = String(path).startsWith("/api/admin/users?")
        ? page([user("member", displayName)])
        : { sessions: [], audit: [] };
      return new Response(JSON.stringify({ data }));
    });
    await act(async () => root.render(createElement(UserQueryLoader, {
      actorRole: "ADMIN", canManageUsers: true, canAssignPermissions: false, canResetPasswords: false,
    })));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const edit = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Edit profile and role"));
    await act(async () => edit!.click());
    const name = container.querySelector<HTMLInputElement>("input[name=displayName]")!;
    name.value = "Renamed Member";
    await act(async () => { name.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

    expect(container.querySelector("aside")?.textContent).toContain("Renamed Member");
    expect(container.querySelector("aside")?.textContent).not.toContain("Original Member");
    expect(container.querySelector("input[name=displayName]")).toBeNull();
  });

  it("disables privileged role assignments for delegated staff in both dialogs", async () => {
    await act(async () => root.render(createElement(UsersWorkspace, {
      actorRole: "STAFF", actorId: "delegate", usersPage: page([user("member", "Member")]),
      canManageUsers: true, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {},
    })));
    const edit = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Edit profile and role"))!;
    await act(async () => edit.click());
    expect(container.querySelector<HTMLOptionElement>("select[name=role] option[value=MANAGER]")?.disabled).toBe(true);
    expect(container.querySelector<HTMLOptionElement>("select[name=role] option[value=STAFF]")?.disabled).toBe(false);
    await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Close edit profile']")!.click());
    const add = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Add team member"))!;
    await act(async () => add.click());
    const manager = [...container.querySelectorAll("label")].find((label) => label.textContent?.includes("Manager (Operations Lead)"));
    expect(manager?.querySelector("input")?.disabled).toBe(true);
  });

  it("shows the first password the server made, only after the user is created (#965)", async () => {
    await act(async () => root.render(createElement(UsersWorkspace, {
      actorRole: "ADMIN", actorId: "admin", usersPage: page([user("member", "Member")]),
      canManageUsers: true, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {},
    })));
    const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(label));
    await act(async () => button("Add team member")!.click());
    const dialog = container.querySelector("[aria-label='Create user onboarding']")!;
    expect(dialog.querySelectorAll("input:not([type=radio])")).toHaveLength(2);
    expect(button("Regenerate password")).toBeUndefined();

    const created = { id: "new", email: "new@example.test", displayName: "New Member", role: "STAFF" };
    vi.mocked(fetch).mockImplementation(async (_url, init) => new Response(JSON.stringify({ data: init?.method === "POST" ? { user: created, temporaryPassword: "FromTheServer-9", temporaryPasswordExpiresAt: "2026-12-30T10:00:00.000Z" } : { sessions: [], audit: [] } })));
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      for (const [index, value] of [created.displayName, created.email].entries()) {
        const input = dialog.querySelectorAll<HTMLInputElement>("input:not([type=radio])")[index];
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    const [url, init] = vi.mocked(fetch).mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(url).toBe("/api/admin/users");
    expect(JSON.parse(String(init?.body))).toEqual({ displayName: "New Member", email: "new@example.test", role: "STAFF" });
    const password = container.querySelector("[aria-label='Temporary access password']")!;
    expect(password.textContent).toContain("New Member");
    expect(password.textContent).toContain("FromTheServer-9");
    await act(async () => button("Done")!.click());
    expect(container.textContent).not.toContain("FromTheServer-9");
  });

  it("renders server pages once in both views, including username-only matches and the final page", async () => {
    const props = { canManageUsers: false, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    navigation.params = new URLSearchParams("q=username-only&page=2&pageSize=20");
    const items = Array.from({ length: 20 }, (_, i) => user(`member-${i + 21}`, `Member ${i + 21}`));
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page(items, { total: 45, page: 2, totalPages: 3, hasNextPage: true }) })));
    expect(container.querySelector("aside")?.textContent).toContain("21–40 of 45");
    expect(container.querySelector("aside")?.textContent).toContain("Member 21");
    expect(container.querySelector("aside")?.textContent).toContain("Member 40");
    const table = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Team table"))!;
    await act(async () => table.click());
    expect(container.querySelectorAll("tbody tr")).toHaveLength(20);
    expect(container.querySelector("tbody")?.textContent).toContain("Member 21");
    expect(container.querySelector("[aria-current=page]")?.textContent).toBe("2");

    navigation.params = new URLSearchParams("page=3");
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([user("last", "Final Member")], { total: 41, page: 3, totalPages: 3 }) })));
    expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(container.textContent).toContain("41–41 of 41 members");
    expect(container.querySelector<HTMLButtonElement>("[aria-label='Next page']")?.disabled).toBe(true);
  });

  it("preserves filters on page navigation and resets the URL page on role, size, and search changes", async () => {
    const props = { canManageUsers: false, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    const query = "q=Member&role=STAFF&page=2&notice=saved";
    navigation.params = new URLSearchParams(query);
    window.history.replaceState(null, "", `/admin/users?${query}`);
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([user("member", "Member")], { total: 45, page: 2, totalPages: 3, hasNextPage: true }) })));
    await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Next page']")!.click());
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toMatchObject({ q: "Member", role: "STAFF", page: "3", notice: "saved" });

    const size = container.querySelector<HTMLSelectElement>("[aria-label='Rows per page']")!;
    await act(async () => { size.value = "50"; size.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(new URLSearchParams(window.location.search).get("pageSize")).toBe("50");
    expect(new URLSearchParams(window.location.search).has("page")).toBe(false);

    window.history.replaceState(null, "", "/admin/users?page=3&notice=saved");
    const role = container.querySelector<HTMLSelectElement>("[aria-label='Filter role']")!;
    await act(async () => { role.value = "MANAGER"; role.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(new URLSearchParams(window.location.search).get("role")).toBe("MANAGER");
    expect(new URLSearchParams(window.location.search).has("page")).toBe(false);

    // Browser navigation supplies a new URL snapshot, without resetting it to mount-time state.
    navigation.params = new URLSearchParams("q=history&role=ADMIN&page=2&pageSize=50");
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([]) })));
    expect(container.querySelector<HTMLInputElement>("[aria-label='Search team members']")?.value).toBe("history");
    expect(container.querySelector<HTMLSelectElement>("[aria-label='Filter role']")?.value).toBe("ADMIN");
  });

  it("lets the Next router observe search, role, and page changes", async () => {
    // Next's patched replaceState ignores URLs whose state already carries its internal __NA marker.
    window.history.replaceState({ __NA: true }, "", "/admin/users");
    const original = window.history.replaceState.bind(window.history);
    vi.spyOn(window.history, "replaceState").mockImplementation((data, unused, url) => {
      if (!(data as { __NA?: boolean } | null)?.__NA && url) navigation.params = new URL(String(url), window.location.href).searchParams;
      original(data, unused, url);
    });
    const props = { canManageUsers: false, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, usersPage: page([user("member", "Member")], { total: 45, totalPages: 3, hasNextPage: true }) })));

    const search = container.querySelector<HTMLInputElement>("[aria-label='Search team members']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Beta");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(navigation.params.get("q")).toBe("Beta");

    const role = container.querySelector<HTMLSelectElement>("[aria-label='Filter role']")!;
    await act(async () => { role.value = "STAFF"; role.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(navigation.params.get("role")).toBe("STAFF");

    await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Next page']")!.click());
    expect(navigation.params.get("page")).toBe("2");
  });
});

describe("permission editor coverage (#604 B2)", () => {
  it("lists every permission the server accepts exactly once, each with its own label", () => {
    const listed = PERMISSION_GROUPS.flatMap((group) => group.permissions);

    expect([...listed].sort()).toEqual([...PERMISSIONS].sort());
    expect(new Set(listed).size).toBe(listed.length);
    for (const permission of PERMISSIONS) expect(permissionLabel(permission), permission).not.toBe(permission.replaceAll(".", " "));
    expect(PERMISSION_GROUPS.every((group) => group.permissions.length > 0)).toBe(true);
  });
});
