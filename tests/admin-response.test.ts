import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminRequestError, adminRequest, readAdminResponse } from "@/app/admin/shared/admin-response";

const correlationId = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";

describe("readAdminResponse", () => {
  it("returns the JSON envelope", async () => {
    const body = await readAdminResponse(new Response(JSON.stringify({ code: "CONFLICT", message: "Version changed", correlationId }), { status: 409 }));
    expect(body).toEqual({ code: "CONFLICT", message: "Version changed", correlationId });
  });

  it.each([
    ["plain text", "Not Found", "text/plain"],
    ["an HTML page", "<html><body><h1>502 Bad Gateway</h1></body></html>", "text/html"],
    ["an empty body", "", "text/plain"],
  ])("reads %s as an empty envelope instead of throwing", async (_label, text, contentType) => {
    await expect(readAdminResponse(new Response(text, { status: 502, headers: { "content-type": contentType } }))).resolves.toEqual({});
  });

  it("keeps the correlation ID header of a non-JSON response", async () => {
    const body = await readAdminResponse(new Response("Bad Gateway", { status: 502, headers: { "x-correlation-id": correlationId } }));
    expect(body).toEqual({ correlationId });
  });
});

describe("adminRequest", () => {
  afterEach(() => vi.restoreAllMocks());

  function respond(response: Response) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
  }

  it("returns the envelope data on success", async () => {
    respond(new Response(JSON.stringify({ data: { id: "loc-1" }, correlationId })));
    await expect(adminRequest("/api/admin/fulfillment-locations")).resolves.toEqual({ id: "loc-1" });
  });

  it("throws the envelope message, code, status, and correlation ID", async () => {
    respond(new Response(JSON.stringify({ code: "CONFLICT", message: "Version changed", correlationId }), { status: 409 }));
    const error = await adminRequest("/api/admin/shop-settings").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AdminRequestError);
    expect(error).toMatchObject({ message: "Version changed", code: "CONFLICT", status: 409, correlationId });
  });

  it("falls back to the code when the envelope has no message", async () => {
    respond(new Response(JSON.stringify({ code: "FORBIDDEN" }), { status: 403 }));
    await expect(adminRequest("/api/admin/shop-settings")).rejects.toThrow("FORBIDDEN");
  });

  it("throws the plain fallback message, not the parser's text, for a non-JSON error body", async () => {
    respond(new Response("Not Found", { status: 404, headers: { "x-correlation-id": correlationId } }));
    const error = await adminRequest("/api/admin/shop-settings", undefined, "Theme request failed").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ message: "Theme request failed", status: 404, correlationId });
    expect((error as Error).message).not.toContain("JSON");
  });

  it("uses \"Request failed\" when no fallback is given", async () => {
    respond(new Response("<html>502 Bad Gateway</html>", { status: 502 }));
    await expect(adminRequest("/api/admin/media")).rejects.toThrow(/^Request failed$/);
  });
});
