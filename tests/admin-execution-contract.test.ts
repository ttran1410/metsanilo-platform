import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/domain/errors";

const { database, currentUser, hasUserPermission } = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => database) }));
vi.mock("@/domain/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/access")>();
  return {
    ...actual,
    currentUser,
    hasUserPermission,
    assertOperationalAccess: vi.fn(actual.assertOperationalAccess),
  };
});
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));

import { authenticateAdminAny, assertAdminPermission, executeAdmin, executeAdminRoute } from "@/app/api/admin/module";
import { assertAdminActionContext } from "@/domain/admin-action-context";
import { failure } from "@/app/api/response";

describe("executeAdmin contract", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "actor-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test", mustChangePassword: false });
    hasUserPermission.mockResolvedValue(true);
  });

  it("requires the declared permission before running the handler", async () => {
    hasUserPermission.mockResolvedValue(false);
    const run = vi.fn();

    await expect(executeAdmin(new Request("http://localhost/api/admin/products"), {
      permission: "catalog.product.read",
      parse: async () => ({ q: "berry" }),
      run,
    })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    expect(hasUserPermission).toHaveBeenCalledWith(database, expect.anything(), "catalog.product.read");
    expect(run).not.toHaveBeenCalled();
  });

  it("passes authenticated actor and active shop context to the handler", async () => {
    const result = await executeAdmin(new Request("http://localhost/api/admin/products", { headers: { "x-admin-request-scope": "products-list", "x-correlation-id": "corr-test" } }), {
      permission: "catalog.product.read",
      parse: async () => ({ q: "berry" }),
      run: async (input, request) => ({ input, actor: request.context.actor, shop: request.context.shop, requestScope: request.request.headers.get("x-admin-request-scope") }),
    });

    expect(result).toEqual({
      input: { q: "berry" },
      actor: expect.objectContaining({ id: "actor-1" }),
      shop: { shopId: "shop-test" },
      requestScope: "products-list",
    });
  });

  it("authenticates before parsing the command", async () => {
    hasUserPermission.mockResolvedValue(false);
    const parse = vi.fn(async () => { throw new DomainError("VALIDATION_ERROR", "bad input", 422); });
    await expect(executeAdmin(new Request("http://localhost/api/admin/products", { method: "POST" }), {
      permission: "catalog.product.write", parse, run: async () => null,
    })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(parse).not.toHaveBeenCalled();
  });

  it("rejects dynamic permission boundaries when no candidate permission is granted", async () => {
    hasUserPermission.mockResolvedValue(false);
    hasUserPermission.mockClear();
    await expect(authenticateAdminAny(new Request("http://localhost/api/admin/settings"), ["settings.read", "settings.operational"])).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(hasUserPermission).toHaveBeenCalledTimes(2);
  });

  it("rejects an actor with mustChangePassword=true in authenticateAdminAny with 403 PASSWORD_CHANGE_REQUIRED", async () => {
    currentUser.mockResolvedValue({ id: "actor-temp", role: "ADMIN", shopId: "shop-test", mustChangePassword: true });
    await expect(
      authenticateAdminAny(new Request("http://localhost/api/admin/settings"), ["settings.read", "settings.operational"])
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
      detail: { reason: "PASSWORD_CHANGE_REQUIRED" },
    });
  });

  it("propagates domain auth errors for the response adapter", async () => {
    currentUser.mockRejectedValue(new DomainError("UNAUTHORIZED", "Authentication required", 401));

    await expect(executeAdmin(new Request("http://localhost/api/admin/products"), {
      permission: "catalog.product.read",
      parse: async () => undefined,
      run: async () => null,
    })).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("rejects an actor and shop from different tenants", () => {
    expect(() => assertAdminActionContext({
      actor: { id: "actor-1", role: "ADMIN", shopId: "shop-a" },
      shop: { id: "shop-b" },
    })).toThrow("Admin action context shop mismatch");
  });

  it.each([
    ["Orders", "/api/admin/orders", "orders.read"],
    ["Users", "/api/admin/users", "shop_users.read"],
    ["Customers", "/api/admin/customers", "customers.read"],
    ["Availability", "/api/admin/availability", "availability.read"],
  ])("rejects a cross-shop actor for the %s module before permission checks", async (_module, path, permission) => {
    hasUserPermission.mockClear();
    currentUser.mockResolvedValue({ id: "actor-other", role: "ADMIN", shopId: "shop-other" });
    const run = vi.fn();

    await expect(executeAdmin(new Request(`http://localhost${path}`), {
      permission: permission as "orders.read",
      parse: async () => undefined,
      run,
    })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    expect(hasUserPermission).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects an actor with mustChangePassword=true with 403 PASSWORD_CHANGE_REQUIRED before executing handler", async () => {
    currentUser.mockResolvedValue({ id: "actor-temp", role: "ADMIN", shopId: "shop-test", mustChangePassword: true });
    const run = vi.fn();

    await expect(executeAdmin(new Request("http://localhost/api/admin/products"), {
      permission: "catalog.product.read",
      parse: async () => undefined,
      run,
    })).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
      detail: { reason: "PASSWORD_CHANGE_REQUIRED" },
    });

    expect(run).not.toHaveBeenCalled();
  });

  it("preserves a valid request correlation ID and replaces invalid IDs", async () => {
    const valid = failure(new DomainError("FORBIDDEN", "Denied", 403), new Request("http://localhost", { headers: { "x-correlation-id": "123e4567-e89b-12d3-a456-426614174000" } }));
    expect((await valid.json()).correlationId).toBe("123e4567-e89b-12d3-a456-426614174000");

    const invalid = failure(new DomainError("FORBIDDEN", "Denied", 403), new Request("http://localhost", { headers: { "x-correlation-id": "not-safe" } }));
    expect((await invalid.json()).correlationId).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

describe("executeAdminRoute contract", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "actor-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test", mustChangePassword: false });
    hasUserPermission.mockResolvedValue(true);
  });

  it("returns JSON success response with correlation ID and custom status", async () => {
    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/products", {
        headers: { "x-correlation-id": "123e4567-e89b-12d3-a456-426614174000" },
      }),
      {
        permission: "catalog.product.read",
        run: async () => ({ id: "prod-1", name: "Lingonberry" }),
        status: 201,
      },
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(response.headers.get("x-correlation-id")).toBe("123e4567-e89b-12d3-a456-426614174000");
    const json = await response.json();
    expect(json).toEqual({
      data: { id: "prod-1", name: "Lingonberry" },
      correlationId: "123e4567-e89b-12d3-a456-426614174000",
    });
  });

  it("attaches custom response headers if provided", async () => {
    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/products"),
      {
        permission: "catalog.product.read",
        run: async () => ({ ok: true }),
        headers: { "Cache-Control": "no-store", "x-custom-header": "test-val" },
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("x-custom-header")).toBe("test-val");
  });

  it("catches DomainError and returns JSON failure response without throwing", async () => {
    hasUserPermission.mockResolvedValue(false);
    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/products"),
      {
        permission: "catalog.product.read",
        run: async () => ({ ok: true }),
      },
    );

    expect(response.status).toBe(403);
    const json = await response.json();
    expect(json.code).toBe("FORBIDDEN");
  });

  it("logs safe route and phase diagnostics without exposing unexpected error details", async () => {
    const correlationId = "123e4567-e89b-12d3-a456-426614174000";
    const sensitiveMessage = "private database detail";
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await executeAdminRoute(
        new Request("http://localhost/api/admin/storefront-theme/drafts/draft-1/publish", {
          headers: { "x-correlation-id": correlationId },
        }),
        {
          permission: "theme.manage",
          run: async () => { throw new TypeError(sensitiveMessage); },
        },
      );

      expect(response.status).toBe(500);
      expect(logError).toHaveBeenCalledWith("Request failed", {
        correlationId,
        errorType: "TypeError",
        route: "/api/admin/storefront-theme/drafts/draft-1/publish",
        phase: "application",
      });
      expect(JSON.stringify(logError.mock.calls)).not.toContain(sensitiveMessage);
    } finally {
      logError.mockRestore();
    }
  });

  it("supports permissions array with dynamic authorization check", async () => {
    hasUserPermission.mockImplementation(async (_db, _actor, perm) => perm === "settings.operational");

    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/settings"),
      {
        permissions: ["settings.read", "settings.operational"],
        run: async () => ({ mode: "operational" }),
      },
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data).toEqual({ mode: "operational" });
  });

  it("handles parse function correctly", async () => {
    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/products?q=blueberry"),
      {
        permission: "catalog.product.read",
        parse: async (req) => new URL(req.url).searchParams.get("q"),
        run: async (q) => ({ query: q }),
      },
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data).toEqual({ query: "blueberry" });
  });

  it("runs action authorization after parsing", async () => {
    hasUserPermission.mockImplementation(async (_db, _actor, permission) => permission === "orders.update");
    const response = await executeAdminRoute(
      new Request("http://localhost/api/admin/orders/order-1", { method: "PATCH" }),
      {
        permissions: ["orders.transition", "orders.update"],
        parse: async () => ({ action: "transition" }),
        authorize: async (input, { context }) => assertAdminPermission(context, input.action === "transition" ? "orders.transition" : "orders.update"),
        run: async () => ({ ok: true }),
      },
    );

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("FORBIDDEN");
  });
});
