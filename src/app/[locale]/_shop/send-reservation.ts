import type { SentOrder } from "@/domain/orders";
import type { Locale } from "@/lib/format";
import type { PublicProduct } from "./catalog";
import { copy } from "@/lib/i18n";
import { reservationWords } from "./reservation-words";

const gone = (locale: Locale) => `${reservationWords[locale].lost.gone.title()}. ${reservationWords[locale].lost.gone.text}`;

/** What the customer can do after a refusal, by server code. The server's own message can be meant for staff. */
const refusalCopy = {
  fi: {
    SAME_DAY_CUTOFF: "Saman päivän varaukset ovat sulkeutuneet. Valitse toinen päivä.",
    SOLD_OUT: "Tälle päivälle ei ole enää riittävästi kapasiteettia. Valitse toinen päivä.",
    CAPACITY_CHANGED: "Tälle päivälle ei ole enää riittävästi kapasiteettia. Valitse toinen päivä.",
    NOT_AVAILABLE: gone("fi"),
    DATE_CLOSED: "Tätä päivää ei voi enää varata. Valitse toinen päivä tai marja, tai ota meihin yhteyttä.",
    IDEMPOTENCY_CONFLICT: "Olemme ehkä jo saaneet varauksesi. Ota meihin yhteyttä ennen kuin lähetät uuden pyynnön.",
  },
  en: {
    SAME_DAY_CUTOFF: "Same-day reservations are closed. Please choose another date.",
    SOLD_OUT: "There is no longer enough capacity for this date. Please choose another date.",
    CAPACITY_CHANGED: "There is no longer enough capacity for this date. Please choose another date.",
    NOT_AVAILABLE: gone("en"),
    DATE_CLOSED: "This date can no longer be reserved. Please choose another date or berry, or contact us.",
    IDEMPOTENCY_CONFLICT: "We may already have your reservation. Please contact us before you send another request.",
  },
} satisfies Record<Locale, Record<string, string>>;

/** An unknown code, or no answer at all, says only that it could not be sent. */
export const refusalText = (code: string | undefined, locale: Locale) => (refusalCopy[locale] as Record<string, string>)[code ?? ""] ?? copy[locale].error;

/** The berries and days as they are now. Nothing when they cannot be read, or not soon: what the shop just said matters more. */
export async function loadProductsNow(locale: Locale): Promise<PublicProduct[] | undefined> {
  try {
    const response = await fetch(`/api/public/catalog?locale=${locale}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return response.ok ? (await response.json()).data.products : undefined;
  } catch {
    return undefined;
  }
}

/** The size has another price or other litres than the page showed. The page never sends a number that the size does not allow, so that one means other litres too. */
export const isChangedSize = (code: string | undefined) => code === "PACKAGE_CHANGED" || code === "INVALID_QUANTITY";

/** Without a `code` the shop did not answer, so it is not known whether the reservation arrived. */
type Answer = { receipt: SentOrder } | { receipt?: undefined; code?: string; fieldErrors?: Record<string, string> };

/** Sends a reservation. The same `idempotencyKey` never makes two. */
export async function sendReservation(payload: { idempotencyKey: string } & Record<string, unknown>): Promise<Answer> {
  try {
    const response = await fetch("/api/public/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    return response.ok ? { receipt: body.data } : { code: body.code, fieldErrors: body.fieldErrors };
  } catch {
    return {};
  }
}

/** `ok` is the same answer for every number (#1196). Without `ok` and `code` the shop did not answer. */
type WaitAnswer = { ok: true; code?: undefined; fieldErrors?: undefined } | { ok?: undefined; code?: string; fieldErrors?: Record<string, string> };

/** Joins the waiting list of a full day. The same `idempotencyKey` never saves twice. */
export async function sendWaitingWish(payload: { idempotencyKey: string } & Record<string, unknown>): Promise<WaitAnswer> {
  try {
    const response = await fetch("/api/public/waiting-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) return { ok: true };
    const body = await response.json();
    return { code: body.code, fieldErrors: body.fieldErrors };
  } catch {
    return {};
  }
}
