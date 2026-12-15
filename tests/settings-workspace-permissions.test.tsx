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
  canManageFulfillment: false,
  canManageSources: false,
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
    const readOnlyIdentity = renderSettings("identity", { canManageMedia: true });
    const noMediaAccess = renderSettings("identity", { canManageMedia: false });

    expect(readOnlyIdentity).toContain("disabled=\"\"");
    expect(readOnlyIdentity).not.toContain("Save identity and contact");
    expect(readOnlyIdentity).toContain("Drop an image or choose a file");
    expect(noMediaAccess).not.toContain("Drop an image or choose a file");
  });

  it("uses fulfillment permission instead of general settings permission", () => {
    const fulfillmentManager = renderSettings("fulfillment", { canManageFulfillment: true });
    const generalSettingsManager = renderSettings("fulfillment", { canManageSettings: true });

    expect(fulfillmentManager).toContain("Add fulfilment location");
    expect(generalSettingsManager).not.toContain("Add fulfilment location");
  });

  it("uses source permission instead of general settings permission", () => {
    const sourceManager = renderSettings("channels", { canManageSources: true });
    const generalSettingsManager = renderSettings("channels", { canManageSettings: true });

    expect(sourceManager).toContain("Add custom order channel");
    expect(generalSettingsManager).not.toContain("Add custom order channel");
  });
});