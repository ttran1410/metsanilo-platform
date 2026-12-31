import { CORRELATION_ID_HEADER } from "@/lib/correlation-id";

/**
 * Fields of the admin API envelope (`success`/`failure` in src/app/api/response.ts).
 * `data` and `detail` stay untyped, as with `response.json()`; each screen narrows them.
 */
export type AdminResponseBody = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail?: any;
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  correlationId?: string;
};

/**
 * Reads an admin API response body without throwing on a non-JSON body, such as a proxy's 502 page
 * or a platform "Not Found". Such a body reads as an empty envelope (keeping the correlation ID header
 * when present), so the screen shows its own failure message instead of the JSON parser's text.
 * Network and abort errors while reading still throw, as with `response.json()`.
 */
export async function readAdminResponse(response: Response): Promise<AdminResponseBody> {
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (body && typeof body === "object" && !Array.isArray(body)) return body as AdminResponseBody;
  const correlationId = response.headers.get(CORRELATION_ID_HEADER) ?? undefined;
  return correlationId ? { correlationId } : {};
}

/** A failed admin API request, carrying the envelope's message, code, and correlation ID. */
export class AdminRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly correlationId?: string,
    readonly fieldErrors?: Record<string, string>,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "AdminRequestError";
  }
}

/** The ID that support needs to find a failed request, when its answer had one. */
export const supportIdOf = (error: unknown) => error instanceof AdminRequestError ? error.correlationId : undefined;

/** Reads a file, such as an export. A refusal throws an `AdminRequestError`. */
export async function fetchAdminFile(path: string, init?: RequestInit): Promise<{ file: Blob; name?: string }> {
  const response = await fetch(path, { cache: "no-store", ...init });
  if (!response.ok) {
    const body = await readAdminResponse(response);
    throw new AdminRequestError(body.message ?? "The export failed", response.status, body.code, body.correlationId);
  }
  return { file: await response.blob(), name: /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] };
}

/**
 * The message a screen shows when loading one record fails: `notFoundMessage` only for a 404 `NOT_FOUND`,
 * else the request error's message with its correlation ID. Any other error, such as a network failure,
 * shows `failureMessage`.
 */
export function adminLoadErrorMessage(error: unknown, notFoundMessage: string, failureMessage: string): string {
  if (!(error instanceof AdminRequestError)) return failureMessage;
  if (error.status === 404 && error.code === "NOT_FOUND") return notFoundMessage;
  return error.correlationId ? `${error.message} (Reference: ${error.correlationId})` : error.message;
}

/**
 * Fetches an admin API path and returns the envelope's `data`. A failed response throws an
 * `AdminRequestError` with the envelope message, else its code, else `fallbackMessage`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function adminRequest<T = any>(path: string, init?: RequestInit, fallbackMessage = "Request failed"): Promise<T> {
  const response = await fetch(path, init);
  const body = await readAdminResponse(response);
  if (!response.ok) throw new AdminRequestError(body.message ?? body.code ?? fallbackMessage, response.status, body.code, body.correlationId, body.fieldErrors, body.detail);
  return body.data as T;
}
