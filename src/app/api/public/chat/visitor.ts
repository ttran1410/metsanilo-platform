import { DomainError } from "@/domain/errors";
import { VISITOR_KEY_DAYS } from "@/domain/inbox/inbox-values";
import { CHAT_COOKIE } from "@/lib/browser-storage";
import { assertSameOrigin } from "../../request";
import { failure, success } from "../../response";

/** The key in the visitor's cookie (#1205). Never log it, or put it in an error or an answer. */
export function cookieKey(request: Request) {
  const cookie = request.headers.get("cookie")?.split(/;\s*/).find((item) => item.startsWith(`${CHAT_COOKIE}=`));
  return cookie?.slice(CHAT_COOKIE.length + 1) || null;
}

function cookieOf(request: Request, key: string | null) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${CHAT_COOKIE}=${key ?? ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${key ? VISITOR_KEY_DAYS * 86_400 : 0}${secure}`;
}

/** One request about the visitor's own conversation: only from the shop's own pages, and never kept in a cache. */
export async function visitorRoute(request: Request, run: (key: string | null) => Promise<{ data: unknown; status?: number; /** Sets the cookie, or with null removes it. */ cookie?: string | null }>) {
  let response: Response;
  try {
    if (request.method === "GET") {
      if (request.headers.get("sec-fetch-site") === "cross-site") throw new DomainError("FORBIDDEN", "Cross-origin request forbidden", 403);
    } else assertSameOrigin(request);
    const { data, status, cookie } = await run(cookieKey(request));
    response = success(data, request, status);
    if (cookie !== undefined) response.headers.set("Set-Cookie", cookieOf(request, cookie));
  } catch (error) {
    response = failure(error, request);
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
