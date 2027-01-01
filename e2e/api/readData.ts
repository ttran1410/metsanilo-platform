import { expect, type APIResponse } from "@playwright/test";
import { z } from "zod";

/** Every successful answer has its content in `data`. */
const envelope = z.object({ data: z.unknown() });

/** Checks the status and the shape of a successful answer, and returns its data. */
export async function readData<T extends z.ZodType>(
  response: APIResponse,
  schema: T,
  status = 200,
): Promise<z.infer<T>> {
  const body = await response.text();
  expect(response.status(), `${response.url()} answered ${body.slice(0, 300)}`).toBe(status);
  return schema.parse(envelope.parse(JSON.parse(body)).data);
}
