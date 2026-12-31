import { loadReservableProducts } from "@/app/[locale]/_shop/load";
import { DomainError } from "@/domain/errors";
import { isLocale } from "@/lib/format";
import { failure, success } from "../../response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The berries, days and litres that the reservation page shows, as they are now. The form reads them again after a refusal (#1142). */
export async function GET(request: Request) {
  try {
    const locale = new URL(request.url).searchParams.get("locale") ?? "";
    if (!isLocale(locale)) throw new DomainError("VALIDATION_ERROR", "Unknown language", 422, { locale: "INVALID" });
    const response = success({ products: await loadReservableProducts(locale) }, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return failure(error, request);
  }
}
