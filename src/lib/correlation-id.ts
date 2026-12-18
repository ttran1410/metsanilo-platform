export const CORRELATION_ID_HEADER = "x-correlation-id";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The caller's correlation ID when it sent a valid one. */
export function incomingCorrelationId(request?: Request): string | undefined {
  const incoming = request?.headers.get(CORRELATION_ID_HEADER)?.trim();

  return incoming && UUID_PATTERN.test(incoming) ? incoming : undefined;
}

export function resolveCorrelationId(request?: Request): string {
  return incomingCorrelationId(request) ?? crypto.randomUUID();
}
