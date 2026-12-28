// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => navigation.params,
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

const savedShop = {
  nameFi: "Metsänilo", nameEn: "Metsanilo", businessName: "", businessId: "", phone: "", email: "", hours: "",
  howItWorksVisible: false, aboutUsVisible: true, reviewsVisible: true, active: false, sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00",
};

describe("Settings workspace loading", () => {
  let container: HTMLDivElement;
  let root: Root;
  let requested: string[];
  let failContact: boolean;
  let saves: unknown[];

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.resetModules();
    requested = [];
    navigation.params = new URLSearchParams();
    failContact = false;
    saves = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
      const url = String(path).split("?")[0];
      requested.push(url);
      if (url === "/api/admin/shop-settings" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        saves.push(body);
        return new Response(JSON.stringify({ data: { ...savedShop, ...body, expected: undefined } }));
      }
      if (url === "/api/admin/shop-settings" && failContact) return new Response(JSON.stringify({ code: "INTERNAL", message: "Shop settings unavailable" }), { status: 500 });
      return new Response(JSON.stringify({ data: url === "/api/admin/shop-settings" ? savedShop : [] }));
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
    const { AdminToastRegion } = await import("@/app/admin/ui/admin-messages");
    await act(async () => root.render(createElement(Fragment, null, createElement(OperationsSettings, { ...noPermissions, ...permissions }), createElement(AdminToastRegion))));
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
    // Logo and favicon load with the page; the storefront images load with the Storefront section (#603).
    expect(requested.filter((url) => url === "/api/admin/media")).toHaveLength(2);

    await act(async () => root.unmount());
    root = createRoot(container);
    requested = [];
    navigation.params = new URLSearchParams("section=storefront");
    await mount({ canReadMedia: true });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(requested.filter((url) => url === "/api/admin/media")).toHaveLength(5);
  });

  it("keeps shop settings read-only until they load, so a save cannot persist placeholder values", async () => {
    failContact = true;
    await mount({ canManageSettings: true });

    const nameInput = () => container.querySelector<HTMLInputElement>("input[name=nameFi]")!;
    expect(container.textContent).toContain("Shop settings unavailable");
    expect(nameInput().disabled).toBe(true);
    expect(container.textContent).not.toContain("Save identity and contact");

    failContact = false;
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")!;
    await act(async () => retry.click());

    expect(container.textContent).not.toContain("Shop settings unavailable");
    expect(nameInput().disabled).toBe(false);
    expect(nameInput().value).toBe("Metsänilo");
    expect(container.textContent).toContain("Save identity and contact");
  });

  it("saves only the changed fields of the submitted section with the values they were loaded with", async () => {
    await mount({ canManageSettings: true });
    const phone = container.querySelector<HTMLInputElement>("input[type=tel], input[name=phone]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(phone, "040 123 4567");
      phone.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const save = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Save identity and contact"))!;
    await act(async () => save.click());

    expect(saves).toEqual([{ phone: "040 123 4567", expected: { phone: "" } }]);
    expect(container.querySelector(".ui-toast")!.textContent).toContain("Shop settings saved.");
  });
});
