import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getDashboardRoute } from "@/app/api/admin/dashboard/route";
import { visitorAddress } from "@/app/api/request";
import { failure, success } from "@/app/api/response";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, requestLimitKeys, requestLimits, shops } from "@/db/schema";
import { getDashboard } from "@/domain/dashboard";
import { cleanUpOldData } from "@/domain/data-cleanup";
import { limitRequests } from "@/domain/request-limits";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-request-limits-test-"));
const ADDRESS = "203.0.113.7";
const NOON = new Date("2027-08-05T09:00:00.000Z");
const RULE = { kind: "waiting_list", max: 3, windowMinutes: 60 };
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

function switchShop(id: string) {
  process.env.SHOP_ID = id;
  resetEnvForTests();
}

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  switchShop("shop-main");
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { timezone: "Europe/Helsinki", active: true, pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" };
  await database.insert(shops).values([
    { ...shop, id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test" },
    { ...shop, id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other" },
  ]);
});
afterEach(() => {
  vi.restoreAllMocks();
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** A public route as a later feature will write it. */
async function send(address: string | null = ADDRESS, { rule = RULE, now = NOON } = {}) {
  const request = new Request("http://localhost/api/public/example", { method: "POST", headers: address === null ? {} : { "x-forwarded-for": address } });
  try {
    await limitRequests(database, rule, visitorAddress(request), now);
    return success({}, request, 201);
  } catch (error) {
    return failure(error, request);
  }
}
const statuses = async (times: number, ...args: Parameters<typeof send>) => {
  const seen: number[] = [];
  for (let index = 0; index < times; index += 1) seen.push((await send(...args)).status);
  return seen;
};
const stored = async () => ({ counts: await database.select().from(requestLimits), keys: await database.select().from(requestLimitKeys) });
const audit = async () => (await database.select().from(auditEntries)).map(({ shopId, actor, action, entityType, detailsJson }) => ({ shopId, actor, action, entityType, details: JSON.parse(detailsJson) }));

describe("request limits (#1194)", () => {
  it("answers 429 over the limit, for this visitor, this kind and this window only", async () => {
    expect(await statuses(3)).toEqual([201, 201, 201]);
    const refused = await send();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_REQUESTS", correlationId: expect.any(String) });

    expect(await statuses(1, "203.0.113.8")).toEqual([201]);
    expect(await statuses(1, ADDRESS, { rule: { ...RULE, kind: "chat_question" } })).toEqual([201]);
    expect(await statuses(1, ADDRESS, { now: new Date("2027-08-05T09:59:59.999Z") })).toEqual([429]);
    expect(await statuses(4, ADDRESS, { now: new Date("2027-08-05T10:00:00.000Z") })).toEqual([201, 201, 201, 429]);
  });

  it("lets no extra request through when many come at once", async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, () => send()));
    expect(answers.filter(({ status }) => status === 201)).toHaveLength(3);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(9);
  });

  it("keeps shops apart", async () => {
    await statuses(3);
    switchShop("shop-other");
    expect(await statuses(1)).toEqual([201]);
    const { keys, counts } = await stored();
    expect(new Set(keys.map(({ key }) => key)).size).toBe(2);
    expect(new Set(counts.map(({ visitorHash }) => visitorHash)).size).toBe(2);
  });

  it("stores the network address nowhere, and a hash that nobody can compare with another day's", async () => {
    const log = vi.spyOn(console, "error");
    await statuses(4);
    await send(ADDRESS, { now: new Date("2027-08-06T09:00:00.000Z") });
    const { counts, keys } = await stored();
    expect(JSON.stringify([counts, keys, log.mock.calls])).not.toContain(ADDRESS);
    expect(counts.map(({ day }) => day)).toEqual(["2027-08-05", "2027-08-06"]);
    expect(counts[0].visitorHash).not.toBe(counts[1].visitorHash);
    expect(keys[0].key).not.toBe(keys[1].key);
  });

  it("makes the hash with the stored key, so nobody can compute it from the address alone", async () => {
    await send();
    await database.update(requestLimitKeys).set({ key: "another key" });
    await send();
    expect((await stored()).counts).toHaveLength(2);
  });

  it.each([
    ["Europe/Helsinki", 201],
    ["America/Los_Angeles", 429],
  ])("starts again at midnight by the clock in %s, which Settings can change", async (timezone, status) => {
    await database.update(shops).set({ timezone });
    const rule = { ...RULE, windowMinutes: 24 * 60 };
    await statuses(3, ADDRESS, { rule, now: new Date("2027-08-05T20:59:00.000Z") });
    expect(await statuses(1, ADDRESS, { rule, now: new Date("2027-08-05T21:01:00.000Z") })).toEqual([status]);
  });

  it("reads the visitor from the header, and counts everybody together without one", async () => {
    await statuses(3, `${ADDRESS}, 10.0.0.1`);
    expect(await statuses(1, ADDRESS)).toEqual([429]);
    expect(await statuses(4, null)).toEqual([201, 201, 201, 429]);
  });
});

describe("cleanup (#1194)", () => {
  const NEXT_DAY = new Date("2027-08-06T05:00:00.000Z");
  /** Two old counts and one of today in this shop, and an old one in the other. */
  async function seed() {
    await send();
    await send("203.0.113.8");
    await send(ADDRESS, { now: NEXT_DAY });
    switchShop("shop-other");
    await send();
    switchShop("shop-main");
  }

  it("deletes the counts and keys of earlier days in this shop only, and writes one entry with counts only", async () => {
    await seed();
    expect(await cleanUpOldData(database, "DASHBOARD", { now: NEXT_DAY })).toMatchObject({ requestCounts: 2 });

    const { counts, keys } = await stored();
    const left = [["shop-main", "2027-08-06"], ["shop-other", "2027-08-05"]];
    expect(counts.map(({ shopId, day }) => [shopId, day]).toSorted()).toEqual(left);
    expect(keys.map(({ shopId, day }) => [shopId, day]).toSorted()).toEqual(left);
    expect(await audit()).toEqual([{ shopId: "shop-main", actor: "system", action: "data.cleaned_up", entityType: "data_cleanup", details: { startedBy: "DASHBOARD", requestCounts: 2 } }]);
    // Today's count goes on where it was.
    expect(await statuses(3, ADDRESS, { now: NEXT_DAY })).toEqual([201, 201, 429]);
  });

  it("writes nothing when nothing is too old, by the shop's clock", async () => {
    await send();
    expect(await cleanUpOldData(database, "DASHBOARD", { now: new Date("2027-08-05T20:59:59.000Z") })).toMatchObject({ requestCounts: 0 });
    expect(await audit()).toEqual([]);
    expect(await cleanUpOldData(database, "DASHBOARD", { now: new Date("2027-08-05T21:00:00.000Z") })).toMatchObject({ requestCounts: 1 });
    expect(await cleanUpOldData(database, "DASHBOARD", { now: new Date("2027-08-05T21:00:00.000Z") })).toMatchObject({ requestCounts: 0 });
    expect(await audit()).toHaveLength(1);
  });

  it("shows the numbers of a trial run and deletes nothing", async () => {
    await seed();
    const before = await stored();
    expect(await cleanUpOldData(database, "SCRIPT", { dryRun: true, now: NEXT_DAY })).toMatchObject({ requestCounts: 2 });
    expect(await stored()).toEqual(before);
    expect(await audit()).toEqual([]);
  });

  it("can be started again after a run that stopped in the middle", async () => {
    await seed();
    const before = await stored();
    await database.run(sql`CREATE TRIGGER stop_cleanup BEFORE INSERT ON audit_entries WHEN NEW.action = 'data.cleaned_up' BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    await expect(cleanUpOldData(database, "DASHBOARD", { now: NEXT_DAY })).rejects.toThrow();
    expect(await stored()).toEqual(before);

    await database.run(sql`DROP TRIGGER stop_cleanup`);
    expect(await cleanUpOldData(database, "DASHBOARD", { now: NEXT_DAY })).toMatchObject({ requestCounts: 2 });
    expect(await audit()).toHaveLength(1);
  });

  it("writes no second entry when another run deleted everything first", async () => {
    await seed();
    const transaction = database.transaction.bind(database);
    vi.spyOn(database, "transaction").mockImplementationOnce(async (...args) => {
      await cleanUpOldData(database, "SCRIPT", { now: NEXT_DAY });
      return transaction(...args);
    });
    expect(await cleanUpOldData(database, "DASHBOARD", { now: NEXT_DAY })).toMatchObject({ requestCounts: 0 });
    expect(await audit()).toMatchObject([{ details: { startedBy: "SCRIPT", requestCounts: 2 } }]);
  });
});

describe("the dashboard starts the cleanup (#1194)", () => {
  async function open() {
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-1194!" });
    resetDatabaseForTests();
    return getDashboardRoute(new Request("http://localhost/api/admin/dashboard", { headers: { cookie: session.headers.get("cookie")! } }));
  }
  const cleanups = async () => database.select().from(auditEntries).where(eq(auditEntries.action, "data.cleaned_up"));

  it("deletes old counts, by System and not by the person who opened it", async () => {
    await send(ADDRESS, { now: new Date("2020-08-05T09:00:00.000Z") });
    expect((await open()).status).toBe(200);
    expect(await stored()).toEqual({ counts: [], keys: [] });
    expect(await cleanups()).toMatchObject([{ actor: "system", detailsJson: JSON.stringify({ startedBy: "DASHBOARD", requestCounts: 1 }) }]);
  });

  it("runs once for dashboards that open together, and later changes are still saved", async () => {
    await send(ADDRESS, { now: new Date("2020-08-05T09:00:00.000Z") });
    const log = vi.spyOn(console, "error");
    const access = { canReadOrders: true, canReadPayments: true };
    await Promise.all([getDashboard(database, access), getDashboard(database, access), getDashboard(database, access)]);
    expect(log).not.toHaveBeenCalled();
    expect(await cleanups()).toHaveLength(1);

    await database.update(shops).set({ nameEn: "Changed later" }).where(eq(shops.id, "shop-main"));
    const other = createDatabaseConnection(process.env.TURSO_DATABASE_URL!);
    const seen = await other.database.select({ nameEn: shops.nameEn }).from(shops).where(eq(shops.id, "shop-main"));
    other.close();
    expect(seen).toEqual([{ nameEn: "Changed later" }]);
  });

  it("does not run for somebody who may not open it", async () => {
    await send(ADDRESS, { now: new Date("2020-08-05T09:00:00.000Z") });
    expect((await getDashboardRoute(new Request("http://localhost/api/admin/dashboard"))).status).toBe(401);
    expect((await stored()).counts).toHaveLength(1);
  });

  it("still loads every part when the cleanup fails, and logs only the type of the error", async () => {
    await send(ADDRESS, { now: new Date("2020-08-05T09:00:00.000Z") });
    await database.run(sql`CREATE TRIGGER stop_cleanup BEFORE DELETE ON request_limits BEGIN SELECT RAISE(ABORT, 'private text'); END`);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await open();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ needsAction: { total: 0 }, funnel: expect.any(Object), volume: expect.any(Object) });
    expect(log.mock.calls).toEqual([["Dashboard part failed", { part: "cleanup", errorType: expect.any(String) }]]);
    expect((await stored()).counts).toHaveLength(1);
  });
});
