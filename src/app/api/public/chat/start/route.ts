import { db } from "@/db/client";
import { chatStart } from "@/domain/chat";
import { DomainError } from "@/domain/errors";
import { isLocale } from "@/lib/format";
import { failure, success } from "../../../response";
import { assertMayPreview } from "../preview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What the chat window shows first (#1199). Only the shop's own pages: a browser says `cross-site` for any other. No CORS headers, so no other site can read it. */
export async function GET(request: Request) {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new DomainError("FORBIDDEN", "Cross-origin request forbidden", 403);
    const query = new URL(request.url).searchParams;
    const locale = query.get("locale") ?? "";
    if (!isLocale(locale)) throw new DomainError("VALIDATION_ERROR", "Unknown language", 422, { locale: "INVALID" });
    // `preview=1`: staff trying a look see the chat also while it is off (#1200).
    const preview = query.get("preview") === "1";
    if (preview) await assertMayPreview(request);
    const response = success(await chatStart(db(), locale, { preview }), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
