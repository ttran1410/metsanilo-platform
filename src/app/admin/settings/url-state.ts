export const SETTINGS_SECTIONS = ["identity", "fulfillment", "payments", "pickerPrices", "channels", "chat", "limits", "levels", "data", "storefront"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Sections of older links. */
const MOVED: Record<string, SettingsSection> = { danger: "limits", themes: "storefront" };

/** Null without a section: a computer then shows the first one, and a phone the list of sections. */
export function parseSettingsSection(params: URLSearchParams): SettingsSection | null {
  const section = params.get("section") ?? "";
  return SETTINGS_SECTIONS.find((known) => known === section) ?? MOVED[section] ?? null;
}

export const settingsUrl = (section: SettingsSection | null) => `/admin/settings${section ? `?section=${section}` : ""}`;
