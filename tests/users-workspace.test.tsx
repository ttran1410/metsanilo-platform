// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: vi.fn() }),
}));

import { UsersWorkspace, type UserRow } from "@/app/admin/users/users-workspace";
import { UserQueryLoader } from "@/app/admin/users/list/query-loader";

function user(id: string, displayName: string): UserRow {
  return { id, displayName, email: `${id}@example.test`, role: "STAFF", permissions: [] };
}

describe("Users workspace query results", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    navigation.params = new URLSearchParams();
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

  it("accepts successive roster results without closing an open profile editor", async () => {
    const props = { canManageUsers: true, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    await act(async () => root.render(createElement(UsersWorkspace, { ...props, initialUsers: [user("alpha", "Alpha Member")] })));
    const edit = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Edit profile and role"));
    expect(edit).toBeDefined();
    await act(async () => edit!.click());
    expect(container.querySelector("input[name=displayName]")).not.toBeNull();

    await act(async () => root.render(createElement(UsersWorkspace, { ...props, initialUsers: [user("beta", "Beta Member")] })));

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
        ? { items: [user("member", displayName)] }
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
});
