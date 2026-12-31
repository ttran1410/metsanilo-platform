import type { StorefrontAppearance, StorefrontLookKey, StorefrontThemeKey } from "@/domain/storefront-looks";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

export type ThemeVersion = StorefrontAppearance & {
  id: string;
  version: number;
  status: "PUBLISHED" | "SUPERSEDED";
  /** For a theme that is no longer live: when the next one took its place. */
  updatedAt: string;
  /** Null for the look the shop had before it first published one. */
  publishedAt: string | null;
  publishedByName: string | null;
};
export type ThemeState = {
  publishedLook: StorefrontLookKey;
  publishedTheme: StorefrontThemeKey;
  draft: StorefrontAppearance & { id: string } | null;
  versions: ThemeVersion[];
  /** The newest version of the shop before the redesign, however old it is. */
  beforeRedesign: ThemeVersion | null;
};

const PATH = "/api/admin/storefront-theme";
const send = (path: string, method: string, body?: unknown) => adminRequest<ThemeState>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
export const loadThemes = () => adminRequest<ThemeState>(PATH, { cache: "no-store" });
export const saveDraft = ({ lookKey, themeKey }: StorefrontAppearance) => send(PATH, "PUT", { lookKey, themeKey });
export const discardDraft = (draftId: string) => send(`${PATH}/drafts/${draftId}`, "DELETE");
/** Sends the look and theme on the screen, so the server refuses when a colleague chose another one meanwhile (#809). */
export const publishDraft = (draftId: string, { lookKey, themeKey }: StorefrontAppearance) => send(`${PATH}/drafts/${draftId}/publish`, "POST", { lookKey, themeKey });
export const goBackTo = (versionId: string) => send(`${PATH}/versions/${versionId}/rollback`, "POST");
/** From now on the shop shows the draft in this browser. */
export const startTrying = () => adminRequest<null>(`${PATH}/try`, { method: "POST" });

/** The server's reason, or null when it gave none that helps. */
export const refusal = (error: unknown) => error instanceof AdminRequestError && error.status < 500 && error.code && error.code !== "STALE_VERSION" ? `${error.message.replace(/\.$/, "")}.` : null;

/** "today, 12.41" or "28 Dec, 12.41". */
export function themeMoment(at: string) {
  const moment = orderMoment(at);
  return moment.includes(",") ? moment : `today, ${moment}`;
}
