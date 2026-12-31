import { DomainError } from "@/domain/errors";

/**
 * Parses a JSON request body. With `maxBytes`, the body is read as a bounded
 * stream: a declared or actual size above the limit throws 413 before parsing.
 */
export async function parseJson<T>(request: Request, options?: { maxBytes: number }): Promise<T> {
  const text = options ? await readBoundedText(request, options.maxBytes) : undefined;
  try {
    return (text === undefined ? await request.json() : JSON.parse(text)) as T;
  } catch {
    throw new DomainError("VALIDATION_ERROR", "Invalid JSON request body", 422);
  }
}

/** Refuses a request that another website sent, or that names no origin. Browsers send `Origin` with every POST. */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  if (!origin) {
    throw new DomainError("FORBIDDEN", "Same-origin request required", 403);
  }
  try {
    const originUrl = new URL(origin);
    if (host && originUrl.host !== host) {
      throw new DomainError("FORBIDDEN", "Cross-origin request forbidden", 403);
    }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError("FORBIDDEN", "Invalid origin header", 403);
  }
}

/** The visitor's network address, for `limitRequests` only: never store or log it. Vercel overwrites this header, so a visitor cannot choose it (docs/architecture/system.md, Request limits). */
export const visitorAddress = (request: Pick<Request, "headers">) => request.headers.get("x-forwarded-for")?.split(",")[0].trim() || null;

async function readBoundedText(request: Request, maxBytes: number) {
  const tooLarge = () => new DomainError("PAYLOAD_TOO_LARGE", "Payload too large", 413);
  // The header is only an early rejection; the byte count below is the contract.
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text + decoder.decode();
}
