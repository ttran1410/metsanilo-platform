// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/app/admin/users/users-workspace", () => ({
  UsersWorkspace: ({ usersPage, onRefreshUsers }: { usersPage: { items: { displayName: string }[] }; onRefreshUsers: () => Promise<void> }) =>
    createElement("aside", null, usersPage.items.map((user) => user.displayName).join(", "),
      createElement("button", { onClick: () => { window.setTimeout(() => { void onRefreshUsers(); }, 1000); } }, "Complete pending save")),
}));

import { UserQueryLoader } from "@/app/admin/users/list/query-loader";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

function response(displayName: string) {
  return new Response(JSON.stringify({ data: { items: [{ id: displayName, displayName, email: null, role: "STAFF", permissions: [] }], total: 1, page: 1, pageSize: 20, totalPages: 1, hasNextPage: false } }));
}

describe("Users query recovery", () => {
  let container: HTMLDivElement;
  let root: Root;
  let pending: { url: string; resolve: (response: Response) => void; reject: (error: unknown) => void }[];
  const props = { actorRole: "ADMIN" as const, canManageUsers: false, canAssignPermissions: false, canResetPasswords: false };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    navigation.params = new URLSearchParams();
    invalidateAdminQuery("users-list");
    pending = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((path) => String(path).startsWith("/api/admin/users?")
      ? new Promise<Response>((resolve, reject) => pending.push({ url: String(path), resolve, reject }))
      : Promise.resolve(new Response(JSON.stringify({ data: { sessions: [], audit: [] } }))));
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

  async function load(query = "") {
    window.history.replaceState(null, "", `/admin/users?${query}`);
    navigation.params = new URLSearchParams(query);
    await act(async () => root.render(createElement(UserQueryLoader, props)));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  }

  it.each(["http", "network"])("shows a recoverable %s failure and retries without the cached failure", async (failure) => {
    await load();
    await act(async () => {
      if (failure === "http") pending[0].resolve(new Response("Unavailable", { status: 503 }));
      else pending[0].reject(new TypeError("Failed to fetch"));
    });
    expect(container.textContent).toContain("Unable to load users");
    expect(container.textContent).not.toContain("No users found");
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(pending).toHaveLength(2);
    await act(async () => pending[1].resolve(response("Recovered Member")));
    expect(container.textContent).toContain("Recovered Member");
    expect(container.textContent).not.toContain("Unable to load users");
  });

  it("shows the server's forbidden message and reference instead of a generic failure", async () => {
    await load();
    await act(async () => pending[0].resolve(new Response(JSON.stringify({ code: "FORBIDDEN", message: "You do not have permission to view users.", correlationId: "corr-403" }), { status: 403 })));
    expect(container.textContent).toContain("You do not have permission to view users. (Reference: corr-403)");
    expect(container.querySelector("aside")).toBeNull();
  });

  it("ignores an older response after the latest query succeeds", async () => {
    await load("q=Alpha");
    await load("q=Beta");
    await act(async () => pending[1].resolve(response("Beta Member")));
    await act(async () => pending[0].resolve(response("Alpha Member")));
    expect(container.querySelector("aside")?.textContent).toContain("Beta Member");
    expect(container.querySelector("aside")?.textContent).not.toContain("Alpha Member");
  });

  it("does not let an old success clear the current query failure", async () => {
    await load("q=Alpha");
    await load("q=Beta");
    await act(async () => pending[1].reject(new TypeError("Failed to fetch")));
    await act(async () => pending[0].resolve(response("Alpha Member")));
    expect(container.textContent).toContain("Unable to load users");
    expect(container.textContent).not.toContain("Alpha Member");
  });

  it("refreshes the current query when a save from an earlier query completes", async () => {
    await load("q=Alpha");
    await act(async () => pending[0].resolve(response("Alpha Member")));
    await act(async () => container.querySelector("button")!.click());
    await load("q=Beta");
    await act(async () => pending[1].resolve(response("Beta Member")));
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(new URL(pending[2].url, "http://localhost").searchParams.get("q")).toBe("Beta");
    await act(async () => pending[2].resolve(response("Beta Updated")));
    expect(container.querySelector("aside")?.textContent).toContain("Beta Updated");
    expect(container.querySelector("aside")?.textContent).not.toContain("Alpha Member");
  });

  it("requests the URL page and canonical page size, then adopts a server-clamped page", async () => {
    await load("q=Member&role=STAFF&page=99&limit=50&notice=saved");
    const request = new URL(pending[0].url, "http://localhost");
    expect(Object.fromEntries(request.searchParams)).toEqual({ q: "Member", role: "STAFF", page: "99", pageSize: "50" });
    await act(async () => pending[0].resolve(new Response(JSON.stringify({ data: {
      items: [], total: 51, page: 2, pageSize: 50, totalPages: 2, hasNextPage: false,
    } }))));
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ q: "Member", role: "STAFF", page: "2", pageSize: "50", notice: "saved" });
  });
});
