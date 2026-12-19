import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  database,
  currentUser,
  hasUserPermission,
  createAdminFulfillmentLocation,
  deleteAdminFulfillmentLocation,
  listAdminFulfillmentLocations,
  updateAdminFulfillmentLocation,
  deleteAdminPaymentMethod,
  listAdminPaymentMethods,
  setAdminPaymentMethod,
  createAdminOrderSource,
  deleteAdminOrderSource,
  listAdminOrderSources,
  updateAdminOrderSource,
  deleteAdminMediaAttachment,
  listAdminMedia,
  uploadAdminMedia,
} = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  createAdminFulfillmentLocation: vi.fn(),
  deleteAdminFulfillmentLocation: vi.fn(),
  listAdminFulfillmentLocations: vi.fn(),
  updateAdminFulfillmentLocation: vi.fn(),
  deleteAdminPaymentMethod: vi.fn(),
  listAdminPaymentMethods: vi.fn(),
  setAdminPaymentMethod: vi.fn(),
  createAdminOrderSource: vi.fn(),
  deleteAdminOrderSource: vi.fn(),
  listAdminOrderSources: vi.fn(),
  updateAdminOrderSource: vi.fn(),
  deleteAdminMediaAttachment: vi.fn(),
  listAdminMedia: vi.fn(),
  uploadAdminMedia: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => database) }));
vi.mock("@/domain/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/access")>();
  return { ...actual, currentUser, hasUserPermission };
});
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/admin-fulfillment-actions", () => ({
  createAdminFulfillmentLocation,
  deleteAdminFulfillmentLocation,
  listAdminFulfillmentLocations,
  updateAdminFulfillmentLocation,
}));
vi.mock("@/domain/admin-payment-method-actions", () => ({
  deleteAdminPaymentMethod,
  listAdminPaymentMethods,
  setAdminPaymentMethod,
}));
vi.mock("@/domain/admin-order-source-actions", () => ({
  createAdminOrderSource,
  deleteAdminOrderSource,
  listAdminOrderSources,
  updateAdminOrderSource,
}));
vi.mock("@/domain/admin-media-actions", () => ({
  deleteAdminMediaAttachment,
  listAdminMedia,
  uploadAdminMedia,
}));

import { DELETE as deleteFulfillmentLocation, PATCH as updateFulfillmentLocation } from "@/app/api/admin/fulfillment-locations/[id]/route";
import { DELETE as deletePaymentMethod, PUT as updatePaymentMethod } from "@/app/api/admin/payment-methods/[method]/route";
import { DELETE as deleteOrderSource, PATCH as updateOrderSource } from "@/app/api/admin/order-sources/[id]/route";
import { GET as listOrderSources, POST as createOrderSource } from "@/app/api/admin/order-sources/route";
import { GET as getAdminMedia } from "@/app/api/admin/media/route";

const correlationId = "123e4567-e89b-12d3-a456-426614174000";
const sessionCookie = "better-auth.session_token=session-token";

function authenticatedRequest(url: string, method: string, body?: string) {
  return new Request(url, {
    method,
    headers: {
      cookie: sessionCookie,
      "content-type": "application/json",
      "x-correlation-id": correlationId,
    },
    body,
  });
}

describe("Settings member route contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUser.mockResolvedValue({ id: "actor-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.test" });
    hasUserPermission.mockResolvedValue(true);
    updateAdminFulfillmentLocation.mockResolvedValue({ id: "location-1" });
    setAdminPaymentMethod.mockResolvedValue({ method: "BANK_TRANSFER", enabled: true });
    updateAdminOrderSource.mockResolvedValue({ id: "source-1" });
    listAdminMedia.mockResolvedValue([]);
  });

  it("keeps the original authenticated request and correlation ID through member updates", async () => {
    const responses = await Promise.all([
      updateFulfillmentLocation(
        authenticatedRequest("http://localhost/api/admin/fulfillment-locations/location-1", "PATCH", JSON.stringify({ nameFi: "Pori" })),
        { params: Promise.resolve({ id: "location-1" }) },
      ),
      updatePaymentMethod(
        authenticatedRequest("http://localhost/api/admin/payment-methods/BANK_TRANSFER", "PUT", JSON.stringify({ enabled: true })),
        { params: Promise.resolve({ method: "BANK_TRANSFER" }) },
      ),
      updateOrderSource(
        authenticatedRequest("http://localhost/api/admin/order-sources/source-1", "PATCH", JSON.stringify({ labelEn: "Website" })),
        { params: Promise.resolve({ id: "source-1" }) },
      ),
    ]);

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    for (const response of responses) {
      expect(response.headers.get("x-correlation-id")).toBe(correlationId);
      expect(await response.json()).toMatchObject({ data: expect.anything(), correlationId });
    }
    expect(currentUser.mock.calls.length).toBe(3);
    for (const [, request] of currentUser.mock.calls) {
      expect((request as Request).headers.get("cookie")).toBe(sessionCookie);
    }
    expect(updateAdminFulfillmentLocation).toHaveBeenCalledWith(
      database,
      { actor: expect.objectContaining({ id: "actor-1" }), shop: { id: "shop-test" } },
      expect.objectContaining({ id: "location-1", values: expect.objectContaining({ nameFi: "Pori" }) }),
    );
    expect(updateAdminOrderSource).toHaveBeenCalledWith(
      database,
      { actor: expect.objectContaining({ id: "actor-1" }), shop: { id: "shop-test" } },
      "source-1",
      expect.objectContaining({ labelEn: "Website" }),
    );
  });

  it("forwards localized payment instructions to the domain action", async () => {
    const request = authenticatedRequest(
      "http://localhost/api/admin/payment-methods/BANK_TRANSFER",
      "PUT",
      JSON.stringify({ enabled: true, instructionsFi: "Maksa viitteellä 123", instructionsEn: "Pay using reference 123" }),
    );

    const response = await updatePaymentMethod(request, { params: Promise.resolve({ method: "BANK_TRANSFER" }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { method: "BANK_TRANSFER", enabled: true },
      correlationId,
    });
    expect(setAdminPaymentMethod).toHaveBeenCalledWith(
      database,
      { actor: expect.objectContaining({ id: "actor-1" }), shop: { id: "shop-test" } },
      "BANK_TRANSFER",
      true,
      { instructionsFi: "Maksa viitteellä 123", instructionsEn: "Pay using reference 123" },
    );
  });

  it("returns the standard validation envelope for malformed order-source JSON", async () => {
    const response = await updateOrderSource(
      authenticatedRequest("http://localhost/api/admin/order-sources/source-1", "PATCH", "{"),
      { params: Promise.resolve({ id: "source-1" }) },
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId });
    expect(updateAdminOrderSource).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "fulfillment location updates",
      run: () => updateFulfillmentLocation(
        authenticatedRequest("http://localhost/api/admin/fulfillment-locations/location-1", "PATCH", JSON.stringify({ nameFi: 1 })),
        { params: Promise.resolve({ id: "location-1" }) },
      ),
      action: updateAdminFulfillmentLocation,
    },
    {
      name: "payment method updates",
      run: () => updatePaymentMethod(
        authenticatedRequest("http://localhost/api/admin/payment-methods/BANK_TRANSFER", "PUT", JSON.stringify({ enabled: "yes" })),
        { params: Promise.resolve({ method: "BANK_TRANSFER" }) },
      ),
      action: setAdminPaymentMethod,
    },
  ])("returns the standard validation envelope for invalid $name", async ({ run, action }) => {
    const response = await run();

    expect(response.status).toBe(422);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId });
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "fulfillment-location PATCH",
      permission: "settings.fulfillment.manage",
      run: () => updateFulfillmentLocation(
        authenticatedRequest("http://localhost/api/admin/fulfillment-locations/location-1", "PATCH", JSON.stringify({ nameFi: "Pori" })),
        { params: Promise.resolve({ id: "location-1" }) },
      ),
      actions: [updateAdminFulfillmentLocation],
    },
    {
      name: "fulfillment-location DELETE",
      permission: "settings.fulfillment.manage",
      run: () => deleteFulfillmentLocation(
        authenticatedRequest("http://localhost/api/admin/fulfillment-locations/location-1", "DELETE"),
        { params: Promise.resolve({ id: "location-1" }) },
      ),
      actions: [deleteAdminFulfillmentLocation],
    },
    {
      name: "order-source PATCH",
      permission: "settings.sources.manage",
      run: () => updateOrderSource(
        authenticatedRequest("http://localhost/api/admin/order-sources/source-1", "PATCH", JSON.stringify({ labelEn: "Website" })),
        { params: Promise.resolve({ id: "source-1" }) },
      ),
      actions: [updateAdminOrderSource],
    },
    {
      name: "order-source DELETE",
      permission: "settings.sources.manage",
      run: () => deleteOrderSource(
        authenticatedRequest("http://localhost/api/admin/order-sources/source-1", "DELETE"),
        { params: Promise.resolve({ id: "source-1" }) },
      ),
      actions: [deleteAdminOrderSource],
    },
    {
      name: "payment-method PUT",
      permission: "settings.operational",
      run: () => updatePaymentMethod(
        authenticatedRequest("http://localhost/api/admin/payment-methods/BANK_TRANSFER", "PUT", JSON.stringify({ enabled: true })),
        { params: Promise.resolve({ method: "BANK_TRANSFER" }) },
      ),
      actions: [setAdminPaymentMethod],
    },
    {
      name: "payment-method DELETE",
      permission: "settings.operational",
      run: () => deletePaymentMethod(
        authenticatedRequest("http://localhost/api/admin/payment-methods/CARD", "DELETE"),
        { params: Promise.resolve({ method: "CARD" }) },
      ),
      actions: [deleteAdminPaymentMethod],
    },
    {
      name: "media GET",
      permission: "media.read",
      run: () => getAdminMedia(authenticatedRequest("http://localhost/api/admin/media?pageKey=logo", "GET")),
      actions: [listAdminMedia],
    },
  ])("returns the standard forbidden envelope for $name without calling its action", async ({ permission, run, actions }) => {
    hasUserPermission.mockResolvedValue(false);

    const response = await run();

    expect(response.status).toBe(403);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN", correlationId });
    expect(hasUserPermission).toHaveBeenCalledWith(database, expect.objectContaining({ id: "actor-1" }), permission);
    for (const action of actions) expect(action).not.toHaveBeenCalled();
  });

  it("authorizes media listing with read permission rather than write permission", async () => {
    hasUserPermission.mockImplementation(async (_database, _actor, permission) => permission === "media.read");

    const response = await getAdminMedia(new Request("http://localhost/api/admin/media?pageKey=logo", {
      headers: { cookie: sessionCookie, "x-correlation-id": correlationId },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [], correlationId });
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(hasUserPermission).toHaveBeenCalledWith(database, expect.objectContaining({ id: "actor-1" }), "media.read");
    expect(hasUserPermission).not.toHaveBeenCalledWith(database, expect.anything(), "media.write");
  });

  it.each(["orders.read", "settings.sources.read"])("lets %s read the order-source list, but not change it (#604 B1)", async (granted) => {
    hasUserPermission.mockImplementation(async (_database, _actor, permission) => permission === granted);
    listAdminOrderSources.mockResolvedValue([{ id: "source-1", key: "WEBSITE" }]);

    const read = await listOrderSources(authenticatedRequest("http://localhost/api/admin/order-sources", "GET"));
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ data: [{ key: "WEBSITE" }] });

    const create = await createOrderSource(authenticatedRequest("http://localhost/api/admin/order-sources", "POST", JSON.stringify({ key: "INSTAGRAM", labelFi: "Instagram", labelEn: "Instagram", active: true, sortOrder: 9 })));
    expect(create.status).toBe(403);
    expect(createAdminOrderSource).not.toHaveBeenCalled();
  });

  it("refuses the order-source list without orders.read or settings.sources.read", async () => {
    hasUserPermission.mockImplementation(async (_database, _actor, permission) => permission === "reviews.read");

    expect((await listOrderSources(authenticatedRequest("http://localhost/api/admin/order-sources", "GET"))).status).toBe(403);
    expect(listAdminOrderSources).not.toHaveBeenCalled();
  });
});
