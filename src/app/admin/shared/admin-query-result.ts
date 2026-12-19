export type AdminQueryFailure = {
  ok: false;
  /** HTTP status, or 0 when the request never received a response. */
  status: number;
  /** Stable API error code, when the server sent one. */
  code?: string;
  message: string;
  correlationId?: string;
};

export type AdminQueryResult<T> =
  | { ok: true; data: T; correlationId?: string }
  | AdminQueryFailure;

export function isAbortError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function formatAdminQueryError(result: AdminQueryFailure, fallbackMessage: string) {
  const base = result.message.trim() || `${fallbackMessage}${result.status ? ` (HTTP ${result.status}).` : "."}`;
  return result.correlationId ? `${base} (Reference: ${result.correlationId})` : base;
}

type FetchAdminQueryOptions<T> = {
  path: string;
  scope: string;
  fallbackMessage: string;
  signal?: AbortSignal;
  readData: (data: unknown) => T | null;
};

export async function fetchAdminQuery<T>({
  path,
  scope,
  fallbackMessage,
  signal,
  readData,
}: FetchAdminQueryOptions<T>): Promise<AdminQueryResult<T>> {
  const response = await fetch(path, {
    cache: "no-store",
    signal,
    headers: { "x-admin-request-scope": scope },
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const code = typeof body?.code === "string" ? body.code : undefined;
  const correlationId =
    typeof body?.correlationId === "string"
      ? body.correlationId
      : response.headers.get("x-correlation-id") ?? undefined;

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code,
      message: message || `${fallbackMessage} (HTTP ${response.status}).`,
      correlationId,
    };
  }

  const data = readData(body?.data);
  if (data === null) {
    return {
      ok: false,
      status: response.status,
      message: message || fallbackMessage,
      correlationId,
    };
  }

  return { ok: true, data, correlationId };
}

type LoadAdminQueryOptions<T> = FetchAdminQueryOptions<T> & {
  isCurrentRequest: () => boolean;
  onSuccess: (data: T) => void;
  onError: (message: string) => void;
};

export async function loadAdminQuery<T>({
  isCurrentRequest,
  onSuccess,
  onError,
  ...fetchOptions
}: LoadAdminQueryOptions<T>): Promise<void> {
  try {
    const result = await fetchAdminQuery(fetchOptions);
    if (!isCurrentRequest()) return;
    if (result.ok) onSuccess(result.data);
    else onError(formatAdminQueryError(result, fetchOptions.fallbackMessage));
  } catch (error) {
    if (isCurrentRequest() && !isAbortError(error)) {
      onError(`${fetchOptions.fallbackMessage}. Check your connection and try again.`);
    }
  }
}
