import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, sql } from "drizzle-orm";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { GET as getAvailabilityWorkspace } from "@/app/api/admin/availability/route";
import { PUT } from "@/app/api/admin/availability/[id]/route";
import { POST as previewDay } from "@/app/api/admin/availability/[id]/preview/route";
import { POST } from "@/app/api/admin/availability/plan/route";
import { POST as planBatch } from "@/app/api/admin/availability/plan/batch/route";
import { planAdminAvailability, planAdminAvailabilityBatch, updateAdminAvailability } from "@/domain/admin-availability-actions";

const mismatchedContext = {
  actor: { id: "admin", shopId: "shop-other", role: "ADMIN" as const },
  shop: { id: "shop-main" },
};

describe("Admin Availability action contract", () => {
  it("rejects an update with a mismatched tenant before querying", async () => {
    expect(() => updateAdminAvailability({} as never, mismatchedContext, "availability-1", {
      operation: "CAPACITY",
      expectedVersion: 1,
      capacityMl: 1000,
    })).toThrow("Admin action context shop mismatch");
  });

  it("rejects a plan with a mismatched tenant before planning", async () => {
    expect(() => planAdminAvailability({} as never, mismatchedContext, {
      productId: "product-1",
      frequency: "DAY",
      startDate: "2026-08-29",
      endDate: "2026-08-29",
      capacityMl: 1000,
      manualSoldOut: false,
      expectedRows: [{ date: "2026-08-29", availabilityId: null, version: null }],
    })).toThrow("Admin action context shop mismatch");
  });

  it("rejects a plan batch with a mismatched tenant before planning", () => {
    expect(() => planAdminAvailabilityBatch({} as never, mismatchedContext, {
      plans: [{
        productId: "product-1",
        frequency: "DAY",
        startDate: "2026-08-29",
        endDate: "2026-08-29",
        capacityMl: 1000,
        expectedRows: [{ date: "2026-08-29", availabilityId: null, version: null }],
      }],
    })).toThrow("Admin action context shop mismatch");
  });
});

describe("Availability command authorization", () => {
  const directory = mkdtempSync(join(tmpdir(), "availability-commands-"));
  let database: Database;
  let closeDatabase: () => void;
  let cookie: string;
  let testNumber = 0;

  beforeEach(async () => {
    process.env.TURSO_DATABASE_URL = `file:${join(directory, `${++testNumber}.db`)}`;
    process.env.SHOP_ID = "shop-main";
    resetEnvForTests();
    resetDatabaseForTests();
    const connection = createDatabaseConnection(process.env.TURSO_DATABASE_URL);
    database = connection.database;
    closeDatabase = connection.close;
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
    await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" });
    await database.insert(products).values({ id: "berries", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Test", nameEn: "Test", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
    await database.insert(availability).values({ id: "a1", shopId: "shop-main", productId: "berries", businessDate: "2099-08-13", capacityMl: 10000, reservedMl: 3000, manualSoldOut: true, manualSoldOutReason: "Harvest paused", acceptsOrders: false, cutoffOverride: "OPEN", version: 1, updatedAt: new Date().toISOString() });
    const session = await provisionAuthenticatedTestUser(database, { id: "restricted", shopId: "shop-main", role: "CONTENT_CREATOR", email: "restricted@example.com", password: "Disposable-test-password-349!" });
    cookie = session.headers.get("cookie")!;
  });
  afterEach(() => closeDatabase());
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  async function grant(...permissions: string[]) {
    await database.insert(userPermissions).values(permissions.map((permission) => ({ id: permission, shopId: "shop-main", userId: "restricted", permission, granted: true, updatedAt: new Date().toISOString() })));
  }
  function request(path: string, method: string, body: unknown) {
    return new Request(`http://localhost${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  }
  function getAvailability(query: string) {
    return getAvailabilityWorkspace(new Request(`http://localhost/api/admin/availability${query}`, { headers: { cookie } }));
  }
  function update(body: object, id = "a1") {
    return PUT(request(`/api/admin/availability/${id}`, "PUT", { expectedVersion: 1, ...body }), { params: Promise.resolve({ id }) });
  }
  const planInput = (body: object = {}) => ({ productId: "berries", frequency: "DAY", startDate: "2099-08-13", endDate: "2099-08-14", capacityMl: 27000, ...body });
  function sendPlan(body: object = {}) {
    return POST(request("/api/admin/availability/plan", "POST", planInput(body)));
  }
  function sendBatch(plans: object[]) {
    return planBatch(request("/api/admin/availability/plan/batch", "POST", { plans }));
  }
  async function plan(body: object = {}) {
    if ("preview" in body && body.preview === true) return sendPlan(body);
    if ("expectedRows" in body) return sendPlan(body);
    const previewResponse = await sendPlan({ ...body, preview: true });
    if (!previewResponse.ok) return previewResponse;
    const { data } = await previewResponse.json();
    const expectedRows = data.entries.map(({ date, availabilityId, version }: { date: string; availabilityId: string | null; version: number | null }) => ({ date, availabilityId, version }));
    return sendPlan({ ...body, expectedRows });
  }
  async function reviewedPlan(productId: string, body: object = {}) {
    const planBody = { productId, frequency: "DAY", startDate: "2099-08-13", endDate: "2099-08-14", capacityMl: 27000, ...body };
    const previewResponse = await sendPlan({ ...planBody, preview: true });
    expect(previewResponse.status).toBe(200);
    const { data } = await previewResponse.json();
    return {
      ...planBody,
      expectedRows: data.entries.map(({ date, availabilityId, version }: { date: string; availabilityId: string | null; version: number | null }) => ({ date, availabilityId, version })),
    };
  }
  it("returns availability orders as counts and litres without orders.read, and their references and customers with it (#604 C3)", async () => {
    const now = new Date().toISOString();
    await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "berries", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 2000, active: true, sortOrder: 0, isDefault: true });
    await database.insert(orders).values({ id: "o1", shopId: "shop-main", publicReference: "MN-77", idempotencyKey: "key-o1", productId: "berries", packageId: "package-1", productNameFi: "Test", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 2, volumeMl: 2000, itemSubtotalCents: 4000, finalTotalCents: 4000, fulfillmentDate: "2099-08-13", fulfillmentMethod: "PICKUP", customerName: "Aino Asiakas", mobile: "0401234567", locale: "fi", status: "CONFIRMED", createdAt: now, updatedAt: now });
    await grant("availability.read");

    const hidden = (await (await getAvailability("?startDate=2099-08-13&days=1")).json()).data;
    expect(hidden.canReadOrders).toBe(false);
    expect(hidden.ordersByDate["2099-08-13"]).toMatchObject({ pickupCount: 1, pickupVolumeMl: 2000, totalRevenueCents: null });
    expect(hidden.ordersByDate["2099-08-13"].orders).toMatchObject([{ id: null, publicReference: null, customerName: null, mobile: null, priceCents: null, volumeMl: 2000 }]);
    expect(hidden.queues.picking).toMatchObject([{ id: null, publicReference: null, customerName: null, quantity: 2 }]);
    expect(JSON.stringify(hidden)).not.toMatch(/MN-77|Aino|0401234567/);

    await grant("orders.read");
    const shown = (await (await getAvailability("?startDate=2099-08-13&days=1")).json()).data;
    expect(shown.ordersByDate["2099-08-13"]).toMatchObject({ totalRevenueCents: 4000, orders: [{ id: "o1", publicReference: "MN-77", customerName: "Aino Asiakas", priceCents: 4000 }] });
    expect(shown.queues.picking).toMatchObject([{ id: "o1", publicReference: "MN-77" }]);
  });

  async function insertSecondProduct(reservedMl: number) {
    await database.insert(products).values({ id: "blueberries", shopId: "shop-main", code: "BLUEBERRIES", slug: "blueberries", nameFi: "Blueberries", nameEn: "Blueberries", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
    await database.insert(availability).values({ id: "b1", shopId: "shop-main", productId: "blueberries", businessDate: "2099-08-13", capacityMl: 50000, reservedMl, version: 1, updatedAt: new Date().toISOString() });
  }
  async function snapshot() {
    return { rows: await database.select().from(availability), audits: await database.select().from(auditEntries) };
  }
  async function expectError(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code, correlationId: expect.any(String) });
  }

  describe("the single-day preview names the blocker the save gives (#758)", () => {
    const now = "2098-01-01T00:00:00.000Z";
    const change = (day: Partial<typeof availability.$inferInsert>) => async () => { await database.update(availability).set(day).where(eq(availability.id, "a1")); };
    const harvest = (values: Partial<typeof harvestSeasons.$inferInsert> = {}, parent: Partial<typeof seasons.$inferInsert> = {}) => async () => {
      await database.insert(seasons).values({ id: "season", shopId: "shop-main", nameFi: "Kausi", nameEn: "Season", startDate: "2099-01-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: now, updatedAt: now, ...parent });
      await database.insert(harvestSeasons).values({ id: "harvest", shopId: "shop-main", productId: "berries", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: "2099-08-01", endDate: "2099-08-31", status: "ACTIVE", createdAt: now, updatedAt: now, ...values });
      await change({ seasonId: "harvest" })();
    };
    const preview = async (body: object = {}) => (await previewDay(request("/api/admin/availability/a1/preview", "POST", { expectedVersion: 1, capacityMl: 20000, manualSoldOut: true, ...body }), { params: Promise.resolve({ id: "a1" }) }));
    beforeEach(() => grant("availability.write", "availability.sold_out"));
    afterEach(() => { delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); });

    it.each([
      ["active", harvest(), null], ["upcoming", harvest({ status: "UPCOMING" }), null], ["paused", harvest({ status: "PAUSED" }), null],
      ["completed", harvest({ status: "COMPLETED" }), "PLANNING_BLOCKED"], ["archived", harvest({ archivedAt: now }), "PLANNING_BLOCKED"],
      ["completed season", harvest({}, { status: "COMPLETED" }), "PLANNING_BLOCKED"], ["no season", harvest({ sharedSeasonId: null }), "PLANNING_BLOCKED"],
      ["outside the harvest", harvest({ endDate: "2099-08-12" }), "PLANNING_BLOCKED"], ["past day", change({ businessDate: "2020-08-13" }), "HISTORICAL_DATE"],
      ["old row outside the sale dates", change({ businessDate: "2100-01-01" }), "OUTSIDE_PRODUCT_WINDOW"],
    ] as const)("%s", async (_label, prepare, code) => {
      process.env.SHARED_SEASONS_ENFORCED = "true";
      resetEnvForTests();
      await prepare();
      const before = await snapshot();
      const { impact } = (await (await preview()).json()).data;
      expect(await snapshot()).toEqual(before);
      expect([impact.canApply, impact.blocker?.code ?? null]).toEqual([code === null, code]);

      const saved = await update({ operation: "CAPACITY", capacityMl: 20000 });
      const body = await saved.json();
      if (code === null) { expect(saved.status).toBe(200); return; }
      expect(body).toMatchObject(impact.blocker);
      expect(await snapshot()).toEqual(before);
    });

    it("agrees on the reserved floor and on reopening a full day, at the exact litre", async () => {
      const reopen = { manualSoldOut: false, acceptsOrders: true };
      for (const [body, allowed] of [[{ capacityMl: 2999 }, false], [{ capacityMl: 3000 }, true], [{ capacityMl: 3000, ...reopen }, false], [{ capacityMl: 3000, manualSoldOut: false }, false], [{ capacityMl: 3001, ...reopen }, true]] as const) {
        expect((await (await preview(body)).json()).data.impact, JSON.stringify(body)).toMatchObject({ canApply: allowed, blocker: allowed ? null : { code: "BELOW_RESERVED" } });
      }
      await expectError(await update({ operation: "CAPACITY", capacityMl: 2999 }), 409, "BELOW_RESERVED");
      await change({ capacityMl: 3000 })();
      await expectError(await update({ operation: "SOLD_OUT", manualSoldOut: false }), 409, "BELOW_RESERVED");
    });

    it("lets an open day go down to its reserved litres, as the save does", async () => {
      await change({ manualSoldOut: false, manualSoldOutReason: null, acceptsOrders: true })();
      const { impact } = (await (await preview({ capacityMl: 3000, manualSoldOut: false, acceptsOrders: true })).json()).data;
      expect(impact).toMatchObject({ canApply: true, blocker: null, reopensOrders: false });
      expect((await update({ operation: "CAPACITY", capacityMl: 3000 })).status).toBe(200);
    });

    it("still treats a closed day that is not sold out as reopening", async () => {
      await change({ manualSoldOut: false, manualSoldOutReason: null, acceptsOrders: false })();
      const { impact } = (await (await preview({ capacityMl: 3000, manualSoldOut: false, acceptsOrders: true })).json()).data;
      expect(impact).toMatchObject({ canApply: false, blocker: { code: "BELOW_RESERVED" }, reopensOrders: true });
    });

    it("refuses a stale version in both, and the save checks a season that closed after the preview", async () => {
      process.env.SHARED_SEASONS_ENFORCED = "true";
      resetEnvForTests();
      await harvest()();
      await expectError(await preview({ expectedVersion: 2 }), 409, "STALE_VERSION");
      expect((await (await preview()).json()).data.impact.canApply).toBe(true);
      await database.update(seasons).set({ status: "COMPLETED" });
      const before = await snapshot();
      await expectError(await update({ operation: "CAPACITY", capacityMl: 20000 }), 409, "PLANNING_BLOCKED");
      expect(await snapshot()).toEqual(before);
    });
  });

  it.each([
    "days=abc",
    "days=1.5",
    "days=0",
    "days=61",
    "days=",
    "startDate=2099-02-29",
    "startDate=2099-13-01",
    "startDate=9999-12-31&days=2",
  ])("rejects malformed or unsupported availability query ranges (%s)", async (query) => {
    await grant("availability.read");
    await expectError(await getAvailability(`?${query}`), 422, "VALIDATION_ERROR");
  });

  it("accepts a supported availability query range", async () => {
    await grant("availability.read");
    const response = await getAvailability("?startDate=2099-08-13&days=3");
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({
      startDate: "2099-08-13",
      endDate: "2099-08-15",
      dates: ["2099-08-13", "2099-08-14", "2099-08-15"],
    });
  });

  it("rejects the legacy cutoff-only capacity bypass without any effects", async () => {
    await grant("availability.cutoff.override");
    const before = await snapshot();
    await expectError(await update({ cutoffOverride: null, capacityMl: 25000, manualSoldOut: false, acceptsOrders: true }), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ["availability.cutoff.override", { operation: "CAPACITY", capacityMl: 25000 }],
    ["availability.sold_out", { operation: "CAPACITY", capacityMl: 25000 }],
    ["availability.write", { operation: "SOLD_OUT", manualSoldOut: false }],
    ["availability.write", { operation: "CUTOFF", cutoffOverride: null }],
  ])("denies commands outside %s without changing rows, versions or audits", async (permission, command) => {
    await grant(permission);
    const before = await snapshot();
    await expectError(await update(command), 403, "FORBIDDEN");
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ["availability.cutoff.override", { operation: "CUTOFF", cutoffOverride: null, capacityMl: 25000 }],
    ["availability.sold_out", { operation: "SOLD_OUT", manualSoldOut: false, capacityMl: 25000 }],
    ["availability.write", { operation: "CAPACITY", capacityMl: 25000, manualSoldOut: false }],
  ])("rejects mixed commands even with the selected %s grant", async (permission, command) => {
    await grant(permission);
    const before = await snapshot();
    await expectError(await update(command), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);
  });

  it("lets write-only capacity changes preserve a frozen row and cutoff", async () => {
    await grant("availability.write");
    const response = await update({ operation: "CAPACITY", capacityMl: 15000, source: "QUICK_ADJUST" });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ capacityMl: 15000, reservedMl: 3000, manualSoldOut: true, manualSoldOutReason: "Harvest paused", acceptsOrders: false, cutoffOverride: "OPEN", version: 2 });
    const state = await snapshot();
    expect(state.rows[0]).toMatchObject({ capacityMl: 15000, manualSoldOut: true, acceptsOrders: false, version: 2 });
    expect(state.audits.map((entry) => entry.action)).toEqual(["capacity.updated"]);
  });

  it("lets sold-out-only commands reopen, freeze, and edit a reason without touching capacity or cutoff", async () => {
    await grant("availability.sold_out");
    expect((await update({ operation: "SOLD_OUT", manualSoldOut: false })).status).toBe(200);
    expect((await update({ operation: "SOLD_OUT", expectedVersion: 2, manualSoldOut: true, soldOutReason: "  Rain stopped harvest  " })).status).toBe(200);
    expect((await update({ operation: "SOLD_OUT", expectedVersion: 3, manualSoldOut: true, soldOutReason: "Picker unavailable" })).status).toBe(200);
    const state = await snapshot();
    expect(state.rows[0]).toMatchObject({ capacityMl: 10000, reservedMl: 3000, cutoffOverride: "OPEN", manualSoldOut: true, acceptsOrders: false, manualSoldOutReason: "Picker unavailable", version: 4 });
    expect(state.audits.some((entry) => entry.action === "capacity.updated")).toBe(false);
    expect(state.audits).toEqual(expect.arrayContaining([expect.objectContaining({ action: "sold_out.cleared" }), expect.objectContaining({ action: "sold_out.set" })]));
    expect(state.audits.some((entry) => entry.detailsJson.includes("Picker unavailable"))).toBe(true);
  });

  it("lets cutoff-only commands clear and set an override without clearing a freeze", async () => {
    await grant("availability.cutoff.override");
    const before = await snapshot();
    await expectError(await update({ operation: "CUTOFF" }), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);
    expect((await update({ operation: "CUTOFF", cutoffOverride: null })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 2, cutoffOverride: "CLOSED" })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 3, cutoffOverride: "OPEN" })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 4, cutoffOverride: "CLOSED" })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 5, cutoffOverride: null })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 6, cutoffOverride: "OPEN" })).status).toBe(200);
    const state = await snapshot();
    expect(state.rows[0]).toMatchObject({ capacityMl: 10000, manualSoldOut: true, acceptsOrders: false, manualSoldOutReason: "Harvest paused", cutoffOverride: "OPEN", version: 7 });
    expect(state.audits).toHaveLength(6);
    expect(state.audits.every((entry) => entry.action === "availability.cutoff_override.updated" && entry.shopId === "shop-main" && entry.actor === "restricted@example.com" && entry.entityType === "availability" && entry.entityId === "a1")).toBe(true);
    expect(state.audits.map((entry) => JSON.parse(entry.detailsJson))).toEqual([
      { from: "OPEN", to: null },
      { from: null, to: "CLOSED" },
      { from: "CLOSED", to: "OPEN" },
      { from: "OPEN", to: "CLOSED" },
      { from: "CLOSED", to: null },
      { from: null, to: "OPEN" },
    ]);
  });

  it("does not emit an audit entry when cutoffOverride is unchanged", async () => {
    await grant("availability.cutoff.override");
    expect((await update({ operation: "CUTOFF", cutoffOverride: "OPEN" })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 2, cutoffOverride: null })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 3, cutoffOverride: null })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 4, cutoffOverride: "CLOSED" })).status).toBe(200);
    expect((await update({ operation: "CUTOFF", expectedVersion: 5, cutoffOverride: "CLOSED" })).status).toBe(200);
    const state = await snapshot();
    expect(state.rows[0]).toMatchObject({ cutoffOverride: "CLOSED", version: 6 });
    expect(state.audits.map((entry) => JSON.parse(entry.detailsJson))).toEqual([
      { from: "OPEN", to: null },
      { from: null, to: "CLOSED" },
    ]);
  });

  it("rolls back cutoffOverride and version when audit insertion fails", async () => {
    await grant("availability.cutoff.override");
    const before = await snapshot();
    await database.run(sql.raw("CREATE TRIGGER fail_cutoff_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'availability.cutoff_override.updated' BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END"));
    try {
      const response = await update({ operation: "CUTOFF", cutoffOverride: "CLOSED" });
      expect(response.status).toBe(500);
      expect(await snapshot()).toEqual(before);
    } finally {
      await database.run(sql.raw("DROP TRIGGER IF EXISTS fail_cutoff_audit"));
    }
  });

  it("retains stale-version, reserved-volume, validation, and exhausted-reopen protections", async () => {
    await grant("availability.write", "availability.sold_out", "availability.cutoff.override");
    const before = await snapshot();
    await expectError(await update({ operation: "CUTOFF", expectedVersion: 9, cutoffOverride: null }), 409, "STALE_VERSION");
    await expectError(await update({ operation: "CAPACITY", capacityMl: 2999 }), 409, "BELOW_RESERVED");
    await expectError(await update({ operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: " " }), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);
    await database.update(availability).set({ capacityMl: 3000 }).where(eq(availability.id, "a1"));
    const exhausted = await snapshot();
    await expectError(await update({ operation: "SOLD_OUT", manualSoldOut: false }), 409, "BELOW_RESERVED");
    expect(await snapshot()).toEqual(exhausted);
  });

  it("does not mutate another shop's row", async () => {
    await grant("availability.write");
    // A foreign row is invisible even when the caller knows its identifier.
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "Other", pickupNameEn: "Other", pickupAddress: "Other", pickupInstructionsFi: "Other", pickupInstructionsEn: "Other", pickupTime: "20:00" });
    await database.insert(products).values({ id: "other-product", shopId: "shop-other", code: "OTHER", slug: "other", nameFi: "Other", nameEn: "Other", availableFrom: "2099-01-01", availableThrough: "2099-12-31" });
    await database.insert(availability).values({ id: "other-row", shopId: "shop-other", productId: "other-product", businessDate: "2099-08-13", capacityMl: 8000, reservedMl: 0, version: 1, updatedAt: new Date().toISOString() });
    const before = await snapshot();
    await expectError(await update({ operation: "CAPACITY", capacityMl: 20000 }, "other-row"), 404, "NOT_FOUND");
    expect(await snapshot()).toEqual(before);
  });

  it.each([false, true])("requires write for sold-out-only plan requests, preview=%s", async (preview) => {
    await grant("availability.sold_out");
    const before = await snapshot();
    await expectError(await plan({ preview, manualSoldOut: true, soldOutReason: "Harvest stopped" }), 403, "FORBIDDEN");
    expect(await snapshot()).toEqual(before);
  });

  it("preserves freezes on write-only plans and defaults new rows to open", async () => {
    await grant("availability.write");
    const before = await snapshot();
    await expectError(await plan({ soldOutReason: "Must not change a reason implicitly" }), 422, "VALIDATION_ERROR");
    expect((await plan({ preview: true })).status).toBe(200);
    expect(await snapshot()).toEqual(before);
    expect((await plan()).status).toBe(200);
    const state = await snapshot();
    expect(state.rows).toHaveLength(2);
    expect(state.rows.find((row) => row.id === "a1")).toMatchObject({ capacityMl: 27000, manualSoldOut: true, manualSoldOutReason: "Harvest paused", acceptsOrders: false, cutoffOverride: "OPEN", reservedMl: 3000, version: 2 });
    expect(state.rows.find((row) => row.id !== "a1")).toMatchObject({ capacityMl: 27000, manualSoldOut: false, manualSoldOutReason: null, acceptsOrders: true, version: 1 });
    expect(state.audits).toHaveLength(1);
  });

  it.each(["changed", "deleted", "created"] as const)("rejects an apply when a reviewed row is %s before apply", async (change) => {
    await grant("availability.write");
    const previewResponse = await sendPlan({ preview: true });
    expect(previewResponse.status).toBe(200);
    const { data } = await previewResponse.json();
    const expectedRows = data.entries.map(({ date, availabilityId, version }: { date: string; availabilityId: string | null; version: number | null }) => ({ date, availabilityId, version }));

    if (change === "changed") {
      await database.update(availability).set({ capacityMl: 12000, version: 2 }).where(eq(availability.id, "a1"));
    } else if (change === "deleted") {
      await database.delete(availability).where(eq(availability.id, "a1"));
    } else {
      await database.insert(availability).values({ id: "created-after-preview", shopId: "shop-main", productId: "berries", businessDate: "2099-08-14", capacityMl: 10000, reservedMl: 0, version: 1, updatedAt: new Date().toISOString() });
    }

    const beforeApply = await snapshot();
    await expectError(await sendPlan({ expectedRows }), 409, "STALE_VERSION");
    expect(await snapshot()).toEqual(beforeApply);
  });

  it("requires a reviewed snapshot for apply but not for preview", async () => {
    await grant("availability.write");
    expect((await sendPlan({ preview: true })).status).toBe(200);
    await expectError(await sendPlan(), 422, "VALIDATION_ERROR");
  });

  it("gives single days their own capacity in preview, apply and audit, on saved and new days (#950)", async () => {
    await grant("availability.write");
    await database.insert(availability).values({ id: "a2", shopId: "shop-main", productId: "berries", businessDate: "2099-08-14", capacityMl: 20000, reservedMl: 0, version: 4, updatedAt: new Date().toISOString() });
    // 3 L are reserved on the 13th, so 2 L a day is blocked there and only there.
    const low = { endDate: "2099-08-16", capacityMl: 2000 };
    const blocked = (await (await plan({ ...low, preview: true })).json()).data;
    expect(blocked.entries.map((entry: { canApply: boolean }) => entry.canApply)).toEqual([false, true, true, true]);
    await expectError(await plan(low), 409, "BELOW_RESERVED");
    await expectError(await plan({ ...low, capacityOverrides: [{ date: "2099-08-13", capacityMl: 2999 }] }), 409, "BELOW_RESERVED");

    const solved = { ...low, capacityOverrides: [{ date: "2099-08-13", capacityMl: 3000 }, { date: "2099-08-16", capacityMl: 9000 }] };
    const preview = (await (await plan({ ...solved, preview: true })).json()).data;
    expect(preview.entries.map((entry: { nextCapacityMl: number; canApply: boolean }) => [entry.nextCapacityMl, entry.canApply])).toEqual([[3000, true], [2000, true], [2000, true], [9000, true]]);
    expect(preview.summary).toEqual({ creates: 2, overwrites: 2, blocked: 0 });

    expect((await plan(solved)).status).toBe(200);
    const state = await snapshot();
    expect(Object.fromEntries(state.rows.map((row) => [row.businessDate, [row.capacityMl, row.version]]))).toEqual({
      "2099-08-13": [3000, 2], "2099-08-14": [2000, 5], "2099-08-15": [2000, 1], "2099-08-16": [9000, 1],
    });
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0].actor).toBe("restricted@example.com");
    expect(JSON.parse(state.audits[0].detailsJson!)).toMatchObject({ capacityMl: 2000, capacityOverrides: solved.capacityOverrides });
  });

  it("needs more than the reserved litres on a day with its own capacity when the plan reopens it (#950)", async () => {
    await grant("availability.write", "availability.sold_out");
    const reopen = (capacityMl: number) => ({ manualSoldOut: false, capacityOverrides: [{ date: "2099-08-13", capacityMl }] });
    expect((await (await plan({ ...reopen(3000), preview: true })).json()).data.entries[0].canApply).toBe(false);
    await expectError(await plan(reopen(3000)), 409, "BELOW_RESERVED");
    expect((await plan(reopen(3001))).status).toBe(200);
    expect((await snapshot()).rows.find((row) => row.id === "a1")).toMatchObject({ capacityMl: 3001, acceptsOrders: true });
  });

  it("applies a batch with own capacities together or not at all, and refuses unusable ones (#950)", async () => {
    await grant("availability.write");
    await insertSecondProduct(10000);
    const berries = await reviewedPlan("berries", { capacityMl: 2000, capacityOverrides: [{ date: "2099-08-13", capacityMl: 3000 }] });
    const blueberries = await reviewedPlan("blueberries", { capacityMl: 15000 });
    const before = await snapshot();
    await expectError(await sendBatch([berries, { ...blueberries, capacityMl: 0 }]), 409, "BELOW_RESERVED");
    for (const capacityOverrides of [
      [{ date: "2099-08-15", capacityMl: 5000 }],
      [{ date: "2099-08-13", capacityMl: 5000 }, { date: "2099-08-13", capacityMl: 6000 }],
      [{ date: "2099-08-13", capacityMl: -1 }],
      [{ date: "2099-08-13", capacityMl: 0.5 }],
      [{ date: "2099-02-30", capacityMl: 5000 }],
    ]) {
      await expectError(await sendPlan({ preview: true, capacityOverrides }), 422, "VALIDATION_ERROR");
      await expectError(await sendBatch([{ ...berries, capacityOverrides }, blueberries]), 422, "VALIDATION_ERROR");
    }
    expect(await snapshot()).toEqual(before);

    expect((await sendBatch([berries, blueberries])).status).toBe(200);
    const { rows } = await snapshot();
    expect(rows.filter((row) => row.productId === "berries").map((row) => row.capacityMl).sort()).toEqual([2000, 3000]);
    expect(rows.filter((row) => row.productId === "blueberries").map((row) => row.capacityMl)).toEqual([15000, 15000]);
  });

  it("rolls back every product when a later product plan conflicts, then applies the batch on retry", async () => {
    await grant("availability.write");
    await insertSecondProduct(30000);
    const berriesPlan = await reviewedPlan("berries");
    const blueberriesPlan = await reviewedPlan("blueberries");
    const before = await snapshot();
    await expectError(await sendBatch([berriesPlan, blueberriesPlan]), 409, "BELOW_RESERVED");
    expect(await snapshot()).toEqual(before);

    const retryPlans = [
      await reviewedPlan("berries", { capacityMl: 40000 }),
      await reviewedPlan("blueberries", { capacityMl: 40000 }),
    ];
    const response = await sendBatch(retryPlans);
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: "berries", rows: expect.arrayContaining([expect.objectContaining({ id: "a1", capacityMl: 40000, version: 2 })]) }),
      expect.objectContaining({ productId: "blueberries", rows: expect.arrayContaining([expect.objectContaining({ id: "b1", capacityMl: 40000, version: 2 })]) }),
    ]));
    const state = await snapshot();
    expect(state.rows).toHaveLength(4);
    expect(state.rows.every((row) => row.capacityMl === 40000)).toBe(true);
    expect(state.audits.filter((entry) => entry.action === "availability.planned")).toHaveLength(2);
    expect(state.audits.every((entry) => entry.actor === "restricted@example.com")).toBe(true);
  });

  it("rolls back earlier products when a later product snapshot is stale, then applies after re-preview", async () => {
    await grant("availability.write");
    await insertSecondProduct(10000);
    const berriesPlan = await reviewedPlan("berries");
    const blueberriesPlan = await reviewedPlan("blueberries");
    await database.update(availability).set({ capacityMl: 12000, version: 2 }).where(eq(availability.id, "b1"));
    const before = await snapshot();
    await expectError(await sendBatch([berriesPlan, blueberriesPlan]), 409, "STALE_VERSION");
    expect(await snapshot()).toEqual(before);

    const retryPlans = [await reviewedPlan("berries"), await reviewedPlan("blueberries")];
    expect((await sendBatch(retryPlans)).status).toBe(200);
    const state = await snapshot();
    expect(state.rows.find((row) => row.id === "a1")).toMatchObject({ capacityMl: 27000, version: 2 });
    expect(state.rows.find((row) => row.id === "b1")).toMatchObject({ capacityMl: 27000, version: 3 });
    expect(state.audits).toHaveLength(2);
  });

  it("requires write and explicit sold-out permission for batch apply without effects", async () => {
    const reviewed = {
      productId: "berries",
      frequency: "DAY",
      startDate: "2099-08-13",
      endDate: "2099-08-14",
      capacityMl: 27000,
      expectedRows: [
        { date: "2099-08-13", availabilityId: "a1", version: 1 },
        { date: "2099-08-14", availabilityId: null, version: null },
      ],
    };
    const before = await snapshot();
    await expectError(await sendBatch([reviewed]), 403, "FORBIDDEN");
    await grant("availability.write");
    await expectError(await sendBatch([{ ...reviewed, manualSoldOut: false }]), 403, "FORBIDDEN");
    expect(await snapshot()).toEqual(before);
  });

  it("rejects empty, duplicate-product, unreviewed, and misflagged batches without effects", async () => {
    await grant("availability.write");
    const reviewed = await reviewedPlan("berries");
    const before = await snapshot();
    await expectError(await sendBatch([]), 422, "VALIDATION_ERROR");
    await expectError(await sendBatch([reviewed, reviewed]), 422, "VALIDATION_ERROR");
    await expectError(await sendBatch([{ ...reviewed, expectedRows: [] }]), 422, "VALIDATION_ERROR");
    await expectError(await sendBatch([{ ...reviewed, soldOutReason: "No explicit flag" }]), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);
  });

  it("creates seasonal availability with the resolved season ID when a legacy row exists", async () => {
    await grant("availability.write");
    const seasonId = "late-summer-season";
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: seasonId,
      shopId: "shop-main",
      productId: "berries",
      nameFi: "Late summer",
      nameEn: "Late summer",
      startDate: "2099-08-13",
      endDate: "2099-08-13",
      status: "UPCOMING",
      createdAt: now,
      updatedAt: now,
    });

    const reviewed = await reviewedPlan("berries", {
      startDate: "2099-08-13",
      endDate: "2099-08-13",
    });
    expect(reviewed.expectedRows).toEqual([{ date: "2099-08-13", availabilityId: null, version: null }]);
    const response = await sendBatch([reviewed]);
    expect(response.status).toBe(200);

    const state = await snapshot();
    expect(state.rows).toHaveLength(2);
    expect(state.rows.find((row) => row.seasonId === seasonId)).toMatchObject({
      shopId: "shop-main",
      productId: "berries",
      seasonId,
      businessDate: "2099-08-13",
      capacityMl: 27000,
      version: 1,
    });
    expect(state.rows.find((row) => row.id === "a1")).toMatchObject({
      seasonId: null,
      businessDate: "2099-08-13",
      capacityMl: 10000,
      version: 1,
    });
    expect(state.audits.filter((entry) => entry.action === "availability.planned")).toHaveLength(1);
  });

  it("rejects nonexistent calendar dates in standard and custom plans without effects", async () => {
    await grant("availability.write");
    const before = await snapshot();

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "DAY",
      startDate: "2099-02-30",
      endDate: "2099-02-30",
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "CUSTOM",
      startDate: "2099-02-01",
      endDate: "2099-02-28",
      dates: ["2099-02-30"],
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    await expectError(await sendBatch([{
      productId: "berries",
      frequency: "DAY",
      startDate: "2099-02-30",
      endDate: "2099-02-30",
      capacityMl: 27000,
      expectedRows: [{ date: "2099-02-30", availabilityId: null, version: null }],
    }]), 422, "VALIDATION_ERROR");

    await expectError(await sendBatch([{
      productId: "berries",
      frequency: "CUSTOM",
      startDate: "2099-02-01",
      endDate: "2099-02-28",
      dates: ["2099-02-30"],
      capacityMl: 27000,
      expectedRows: [{ date: "2099-02-30", availabilityId: null, version: null }],
    }]), 422, "VALIDATION_ERROR");

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "DAY",
      startDate: "2099-08-14",
      endDate: "2099-08-13",
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "CUSTOM",
      startDate: "2099-08-13",
      endDate: "2099-08-14",
      dates: ["2099-08-15"],
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    expect(await snapshot()).toEqual(before);
  });

  it("stops server date iteration at 9999-12-31 without overflow", async () => {
    await grant("availability.write");
    await database.update(products).set({ availableThrough: "9999-12-31" }).where(eq(products.id, "berries"));

    const dayPreview = await sendPlan({
      productId: "berries",
      frequency: "DAY",
      startDate: "9999-12-30",
      endDate: "9999-12-31",
      capacityMl: 27000,
      preview: true,
    });
    expect(dayPreview.status).toBe(200);
    expect((await dayPreview.json()).data.entries.map((entry: { date: string }) => entry.date)).toEqual(["9999-12-30", "9999-12-31"]);
  });

  it("refuses a monthly plan, which no screen offers, and changes nothing (#817)", async () => {
    await grant("availability.write");
    const before = await snapshot();
    const monthly = { frequency: "MONTH", startDate: "2099-01-31", endDate: "2099-04-30" };
    await expectError(await sendPlan({ ...monthly, preview: true }), 422, "VALIDATION_ERROR");
    const expectedRows = [{ date: "2099-01-31", availabilityId: null, version: null }];
    await expectError(await sendPlan({ ...monthly, expectedRows }), 422, "VALIDATION_ERROR");
    await expectError(await sendBatch([planInput({ ...monthly, expectedRows })]), 422, "VALIDATION_ERROR");
    expect(await snapshot()).toEqual(before);

    const weekly = await sendPlan({ frequency: "WEEK", startDate: "2099-01-31", endDate: "2099-02-20", preview: true });
    expect((await weekly.json()).data.entries.map((entry: { date: string }) => entry.date)).toEqual(["2099-01-31", "2099-02-07", "2099-02-14"]);
  });

  it("bounds batch plans, reviewed rows, and generated date ranges before applying", async () => {
    await grant("availability.write");
    const base = {
      frequency: "DAY",
      startDate: "2099-08-13",
      endDate: "2099-08-13",
      dates: ["2099-08-13"],
      capacityMl: 27000,
      expectedRows: [{ date: "2099-08-13", availabilityId: null, version: null }],
    };
    const row = { date: "2099-08-13", availabilityId: null, version: null };
    const before = await snapshot();

    const tooManyPlans = Array.from({ length: 21 }, (_, index) => ({ ...base, productId: `product-${index}` }));
    await expectError(await sendBatch(tooManyPlans), 422, "VALIDATION_ERROR");

    const tooManyRowsForOnePlan = Array.from({ length: 367 }, () => row);
    await expectError(await sendBatch([{ ...base, productId: "berries", expectedRows: tooManyRowsForOnePlan }]), 422, "VALIDATION_ERROR");

    const tooManyRowsInBatch = [0, 1, 2].map((index) => ({
      ...base,
      productId: `product-${index}`,
      expectedRows: Array.from({ length: 334 }, () => row),
    }));
    await expectError(await sendBatch(tooManyRowsInBatch), 422, "VALIDATION_ERROR");

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "CUSTOM",
      startDate: "2099-08-13",
      endDate: "2099-08-13",
      dates: Array.from({ length: 367 }, () => "2099-08-13"),
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    await expectError(await sendPlan({
      productId: "berries",
      frequency: "DAY",
      startDate: "2099-01-01",
      endDate: "2100-01-02",
      capacityMl: 27000,
      preview: true,
    }), 422, "VALIDATION_ERROR");

    expect(await snapshot()).toEqual(before);
  });

  it.each([false, true])("requires the additional sold-out grant for explicit plan flags, preview=%s", async (preview) => {
    await grant("availability.write");
    const before = await snapshot();
    await expectError(await plan({ preview, manualSoldOut: false }), 403, "FORBIDDEN");
    expect(await snapshot()).toEqual(before);
  });

  it("lets explicit plans reopen a member-command freeze and freeze both existing and new rows consistently", async () => {
    await grant("availability.write", "availability.sold_out");
    expect((await update({ operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Rain" })).status).toBe(200);
    const response = await plan({ manualSoldOut: false });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "a1", manualSoldOut: false, manualSoldOutReason: null, acceptsOrders: true, reservedMl: 3000, cutoffOverride: "OPEN", version: 3 }),
    ]));
    expect((await snapshot()).rows.every((row) => !row.manualSoldOut && row.acceptsOrders && row.manualSoldOutReason === null)).toBe(true);
    expect((await plan({ endDate: "2099-08-15", manualSoldOut: true, soldOutReason: "Picker unavailable" })).status).toBe(200);
    const state = await snapshot();
    expect(state.rows).toHaveLength(3);
    expect(state.rows.every((row) => row.manualSoldOut && !row.acceptsOrders && row.manualSoldOutReason === "Picker unavailable")).toBe(true);
    expect(state.rows.find((row) => row.id === "a1")).toMatchObject({ reservedMl: 3000, cutoffOverride: "OPEN", version: 4 });
  });

  it.each([4999, 5000, 5001])("previews and atomically guards explicit reopening at capacity %i", async (capacityMl) => {
    await grant("availability.write", "availability.sold_out");
    expect((await plan({ manualSoldOut: true, soldOutReason: "Rain" })).status).toBe(200);
    const second = (await snapshot()).rows.find((row) => row.id !== "a1")!;
    await database.update(availability).set({ reservedMl: 5000 }).where(eq(availability.id, second.id));
    const before = await snapshot();
    const preview = await plan({ preview: true, capacityMl, manualSoldOut: false });
    expect(preview.status).toBe(200);
    const canReopen = capacityMl > 5000;
    expect((await preview.json()).data).toMatchObject({ summary: { blocked: canReopen ? 0 : 1 }, entries: [
      { date: "2099-08-13", canApply: true },
      { date: "2099-08-14", canApply: canReopen },
    ] });
    expect(await snapshot()).toEqual(before);
    const response = await plan({ capacityMl, manualSoldOut: false });
    if (!canReopen) {
      await expectError(response, 409, "BELOW_RESERVED");
      expect(await snapshot()).toEqual(before);
    } else {
      expect(response.status).toBe(200);
      const state = await snapshot();
      expect(state.rows.every((row) => row.capacityMl === 5001 && !row.manualSoldOut && row.acceptsOrders && row.manualSoldOutReason === null)).toBe(true);
      expect(state.audits).toHaveLength(before.audits.length + 1);
    }
  });

  it("allows combined grants for explicit plan flags and rolls back the whole plan on a blocked date", async () => {
    await grant("availability.write", "availability.sold_out");
    expect((await plan({ manualSoldOut: true, soldOutReason: "Rain" })).status).toBe(200);
    const state = await snapshot();
    expect(state.rows.every((row) => row.manualSoldOut && row.manualSoldOutReason === "Rain")).toBe(true);
    const newRow = state.rows.find((row) => row.id !== "a1")!;
    await database.update(availability).set({ reservedMl: 20000 }).where(eq(availability.id, newRow.id));
    const before = await snapshot();
    await expectError(await plan({ capacityMl: 12000, manualSoldOut: false }), 409, "BELOW_RESERVED");
    expect(await snapshot()).toEqual(before);
  });
});
