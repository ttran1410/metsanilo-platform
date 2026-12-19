import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

import { OperationsSettings } from "@/app/admin/settings/settings-workspace";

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

function renderSettings(section: string, permissions: Partial<typeof noPermissions> = {}) {
  navigation.search = section === "identity" ? "" : `section=${section}`;
  return renderToStaticMarkup(createElement(OperationsSettings, { ...noPermissions, ...permissions }));
}

describe("Settings workspace permissions", () => {
  beforeEach(() => {
    navigation.search = "";
  });

  it("keeps identity editing and media upload permissions independent", () => {
    const readOnlyIdentity = renderSettings("identity", { canReadMedia: true, canManageMedia: true });
    const mediaReader = renderSettings("identity", { canReadMedia: true, canManageSettings: true });
    const writeWithoutRead = renderSettings("identity", { canManageMedia: true });

    expect(readOnlyIdentity).toContain("disabled=\"\"");
    expect(readOnlyIdentity).not.toContain("Save identity and contact");
    expect(readOnlyIdentity).toContain("Drop an image or choose a file");
    expect(mediaReader).not.toContain("Drop an image or choose a file");
    expect(mediaReader).not.toContain("permission to view storefront media");
    expect(writeWithoutRead).not.toContain("Drop an image or choose a file");
    expect(writeWithoutRead).toContain("You do not have permission to view storefront media.");
  });

  it("uses media permissions for storefront imagery", () => {
    const mediaManager = renderSettings("storefront", { canReadMedia: true, canManageMedia: true });
    const writeWithoutRead = renderSettings("storefront", { canManageMedia: true, canManageSettings: true });

    expect(mediaManager).toContain("Drop an image or choose a file");
    expect(writeWithoutRead).not.toContain("Drop an image or choose a file");
    expect(writeWithoutRead).toContain("You do not have permission to view storefront media.");
  });

  it("uses fulfillment permissions instead of general settings permission", () => {
    const fulfillmentManager = renderSettings("fulfillment", { canReadFulfillment: true, canManageFulfillment: true });
    const fulfillmentReader = renderSettings("fulfillment", { canReadFulfillment: true, canManageSettings: true });
    const manageWithoutRead = renderSettings("fulfillment", { canManageFulfillment: true });

    expect(fulfillmentManager).toContain("Add fulfilment location");
    expect(fulfillmentManager).not.toContain("permission to view fulfilment locations");
    expect(fulfillmentReader).not.toContain("Add fulfilment location");
    expect(fulfillmentReader).not.toContain("permission to view fulfilment locations");
    expect(manageWithoutRead).not.toContain("Add fulfilment location");
    expect(manageWithoutRead).toContain("You do not have permission to view fulfilment locations.");
  });

  it("uses source permissions instead of general settings permission", () => {
    const sourceManager = renderSettings("channels", { canReadSources: true, canManageSources: true });
    const sourceReader = renderSettings("channels", { canReadSources: true, canManageSettings: true });
    const manageWithoutRead = renderSettings("channels", { canManageSources: true });

    expect(sourceManager).toContain("Add custom order channel");
    expect(sourceManager).not.toContain("permission to view order channels");
    expect(sourceReader).not.toContain("Add custom order channel");
    expect(sourceReader).not.toContain("permission to view order channels");
    expect(manageWithoutRead).not.toContain("Add custom order channel");
    expect(manageWithoutRead).toContain("You do not have permission to view order channels.");
  });

  it("names the missing permission once at the top of each read-only section, and not for editors (#455)", () => {
    const viewOnly = (html: string, label: string) => html.match(new RegExp(`View only: you need the <strong>${label}</strong> permission`, "g"))?.length ?? 0;
    const cases = [
      ["identity", "Change operational settings", {}, { canManageSettings: true }],
      ["payments", "Change operational settings", {}, { canManageSettings: true }],
      ["storefront", "Change operational settings", {}, { canManageSettings: true }],
      ["danger", "Change operational settings", {}, { canManageSettings: true }],
      ["fulfillment", "Manage fulfillment locations", { canReadFulfillment: true }, { canReadFulfillment: true, canManageFulfillment: true }],
      ["channels", "Manage order sources", { canReadSources: true }, { canReadSources: true, canManageSources: true }],
    ] as const;
    for (const [section, label, reader, editor] of cases) {
      const html = renderSettings(section, reader);
      expect(viewOnly(html, label), section).toBe(1);
      expect(renderSettings(section, editor), section).not.toContain("View only");
    }
    expect(renderSettings("identity", { canManageSettings: true, canReadMedia: true })).toContain("you need the <strong>Upload &amp; reorder photo gallery</strong> permission");
    // Without read access the existing "can't view" notice stands alone.
    expect(renderSettings("fulfillment")).not.toContain("View only");
    expect(renderSettings("identity")).not.toContain("Read-only access");
  });
});
