/** Why nothing came: no answer at all, too many (429), the chat was turned off (`CHAT_OFF`), or anything else. */
export type ChatProblem = "offline" | "busy" | "off" | "other";
export type Reply<T> = { ok: true; data: T } | { ok: false; problem: ChatProblem; code?: string; fieldErrors?: Record<string, string> };

/** One request of the website chat (#1200). It never throws. */
export async function callChat<T>(url: string, init?: RequestInit): Promise<Reply<T>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
  } catch {
    return { ok: false, problem: "offline" };
  }
  const body = await response.json().catch(() => null) as { data?: T; code?: string; fieldErrors?: Record<string, string> } | null;
  if (response.ok && body && "data" in body) return { ok: true, data: body.data as T };
  if (!body) return { ok: false, problem: "offline" };
  return { ok: false, problem: response.status === 429 ? "busy" : body.code === "CHAT_OFF" ? "off" : "other", code: body.code, fieldErrors: body.fieldErrors };
}
