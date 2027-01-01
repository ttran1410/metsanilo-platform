import { expect, type APIResponse } from "@playwright/test";
import { errorSchema } from "@api/schemas";

/** An expected refusal: the right status and code, and the support ID in both places. */
export async function expectApiError(response: APIResponse, status: number, code: string) {
  const text = await response.text();
  expect(response.status(), text.slice(0, 300)).toBe(status);
  const error = errorSchema.parse(JSON.parse(text));
  expect(error.code).toBe(code);
  expect(response.headers()["x-correlation-id"]).toBe(error.correlationId);
}
