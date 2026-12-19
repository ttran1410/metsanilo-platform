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
