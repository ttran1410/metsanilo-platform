// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const noPermissions = {
  canManageSettings: false,
  canReadFulfillment: false,
  canManageFulfillment: false,
  canReadSources: false,
  canManageSources: false,
  canReadMedia: false,
  canManageMedia: false,
  canManageTheme: false,
};

describe("Settings workspace loading", () => {
  let container: HTMLDivElement;
  let root: Root;
  let requested: string[];

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.resetModules();
    requested = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (path) => {
      requested.push(String(path).split("?")[0]);
      return new Response(JSON.stringify({ data: String(path).startsWith("/api/admin/contact") ? {} : [] }));
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function mount(permissions: Partial<typeof noPermissions>) {
    const { OperationsSettings } = await import("@/app/admin/settings/settings-workspace");
    await act(async () => root.render(createElement(OperationsSettings, { ...noPermissions, ...permissions })));
  }

  it("requests fulfillment locations only with fulfillment read permission", async () => {
    await mount({ canManageFulfillment: true });
    expect(requested).not.toContain("/api/admin/fulfillment-locations");

    await act(async () => root.unmount());
    root = createRoot(container);
    await mount({ canReadFulfillment: true });
    expect(requested).toContain("/api/admin/fulfillment-locations");
  });

  it("requests order channels only with source read permission", async () => {
    await mount({ canManageSources: true });
    expect(requested).not.toContain("/api/admin/order-sources");

    await act(async () => root.unmount());
    root = createRoot(container);
    await mount({ canReadSources: true });
    expect(requested).toContain("/api/admin/order-sources");
  });

  it("requests storefront media only with media read permission", async () => {
    await mount({ canManageMedia: true });
    expect(requested).not.toContain("/api/admin/media");

    await act(async () => root.unmount());
    root = createRoot(container);
    await mount({ canReadMedia: true });
    expect(requested.filter((url) => url === "/api/admin/media")).toHaveLength(5);
  });
});
