import { db } from "@/db/client";
import { chatStart } from "@/domain/chat";
import { DomainError } from "@/domain/errors";
import { isLocale } from "@/lib/format";
import { failure, success } from "../../../response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What the chat window shows first (#1199). Only the shop's own pages: a browser says `cross-site` for any other. No CORS headers, so no other site can read it. */
export async function GET(request: Request) {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new DomainError("FORBIDDEN", "Cross-origin request forbidden", 403);
    const locale = new URL(request.url).searchParams.get("locale") ?? "";
    if (!isLocale(locale)) throw new DomainError("VALIDATION_ERROR", "Unknown language", 422, { locale: "INVALID" });
    const response = success(await chatStart(db(), locale), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
