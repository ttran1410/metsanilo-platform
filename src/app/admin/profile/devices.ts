/** A sign-in of this person, from `GET /api/auth/session`. */
export type SignIn = { id: string; userAgent: string; lastActivityAt: string };

type Kind = "computer" | "phone" | "tablet";
const SYSTEMS: Record<string, { name: string; kind: Kind }> = {
  macOS: { name: "Mac", kind: "computer" },
  Windows: { name: "Windows computer", kind: "computer" },
  Linux: { name: "Linux computer", kind: "computer" },
  Android: { name: "Android phone", kind: "phone" },
  iOS: { name: "iPhone", kind: "phone" },
  iPadOS: { name: "iPad", kind: "tablet" },
};

/** The server says "Chrome on macOS" (`normalizeUserAgent`). `name` is for a sentence, `label` for a row. */
export function deviceOf(userAgent: string): { name: string; label: string; kind: Kind } {
  const [browser, system] = userAgent.split(" on ");
  const known = SYSTEMS[system];
  if (!known) return { name: "unknown device", label: "Unknown device", kind: "computer" };
  return { ...known, label: browser === "Browser" ? known.name : `${known.name}, ${browser}` };
}
