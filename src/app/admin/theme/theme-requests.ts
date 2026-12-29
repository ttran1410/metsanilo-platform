import type { StorefrontThemeKey } from "@/domain/storefront-themes";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

export type ThemeVersion = {
  id: string;
  version: number;
  themeKey: StorefrontThemeKey;
  status: "PUBLISHED" | "SUPERSEDED";
  /** For a theme that is no longer live: when the next one took its place. */
  updatedAt: string;
  /** Null for the look the shop had before it first published one. */
  publishedAt: string | null;
  publishedByName: string | null;
};
export type ThemeState = { publishedTheme: StorefrontThemeKey; draft: { id: string; themeKey: StorefrontThemeKey } | null; versions: ThemeVersion[] };

export const THEME_NAMES: Record<StorefrontThemeKey, string> = {
  "forest-harvest": "Forest harvest",
  "nordic-ink": "Nordic ink",
  "berry-season": "Berry season",
  "arctic-mist": "Arctic mist",
  "midnight-spruce": "Midnight spruce",
};

const PATH = "/api/admin/storefront-theme";
const send = (path: string, method: string, body?: unknown) => adminRequest<ThemeState>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
export const loadThemes = () => adminRequest<ThemeState>(PATH, { cache: "no-store" });
export const saveDraft = (themeKey: StorefrontThemeKey) => send(PATH, "PUT", { themeKey });
export const discardDraft = (draftId: string) => send(`${PATH}/drafts/${draftId}`, "DELETE");
/** Sends the theme on the screen, so the server refuses when a colleague chose another one meanwhile (#809). */
export const publishDraft = (draftId: string, themeKey: StorefrontThemeKey) => send(`${PATH}/drafts/${draftId}/publish`, "POST", { themeKey });
export const goBackTo = (versionId: string) => send(`${PATH}/versions/${versionId}/rollback`, "POST");

/** The server's reason, or null when it gave none that helps. */
export const refusal = (error: unknown) => error instanceof AdminRequestError && error.status < 500 && error.code && error.code !== "STALE_VERSION" ? `${error.message.replace(/\.$/, "")}.` : null;

/** "today, 12.41" or "28 Dec, 12.41". */
export function themeMoment(at: string) {
  const moment = orderMoment(at);
  return moment.includes(",") ? moment : `today, ${moment}`;
}
