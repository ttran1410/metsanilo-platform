import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config, TransactionMode } from "@libsql/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, customers, orders, packages, products, requestLimitKeys, requestLimits, shops } from "@/db/schema";
import { setCustomerRetentionHold } from "@/domain/customers";
import { PRODUCTION_ORIGIN } from "@/lib/auth-config";

/** What the script connected to. A remote URL is recorded and then served by the disposable database, so nothing leaves this machine. */
const connections = vi.hoisted(() => ({ opened: [] as Config[], databaseUrl: "", beforeTransaction: async () => {} }));
vi.mock("@libsql/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@libsql/client")>();
  return {
    ...actual,
    createClient(config: Config) {
      connections.opened.push(config);
      const client = actual.createClient({ url: connections.databaseUrl });
      const transaction = client.transaction.bind(client);
      client.transaction = async (mode: TransactionMode = "write") => {
        const interrupt = connections.beforeTransaction;
        connections.beforeTransaction = async () => {};
        await interrupt();
        return transaction(mode);
      };
      return client;
    },
  };
});

const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-retention-script-test-"));
const createdAt = "2020-01-01T00:00:00.000Z";
const remoteUrl = "libsql://example.turso.io";
const token = "synthetic-test-token";
const originalArguments = process.argv;
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  vi.stubEnv("TURSO_DATABASE_URL", databaseUrl);
  vi.stubEnv("TURSO_AUTH_TOKEN", undefined);
  vi.stubEnv("SHOP_ID", "shop-main");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("RELEASE_PREFLIGHT", "");
  connections.databaseUrl = databaseUrl;
  connections.beforeTransaction = async () => {};
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { timezone: "Europe/Helsinki", active: true, pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" };
  await database.insert(shops).values([
    { ...shop, id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test" },
    { ...shop, id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other" },
  ]);
  for (const shopId of ["shop-main", "shop-other"]) {
    await database.insert(products).values({ id: `product-${shopId}`, shopId, code: "BERRIES", slug: "berries", nameFi: "Test", nameEn: "Test", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
    await database.insert(packages).values({ id: `package-${shopId}`, shopId, productId: `product-${shopId}`, labelFi: "Test", labelEn: "Test", volumeMl: 5000, priceCents: 1000, active: true, sortOrder: 1 });
  }
});

afterEach(() => {
  closeDatabase();
  process.argv = originalArguments;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function insertOrder(id: string, customerId: string, fulfillmentDate: string, values: Partial<typeof orders.$inferInsert> = {}) {
  const shopId = values.shopId ?? "shop-main";
  await database.insert(orders).values({
    id, shopId, publicReference: `REF-${id}`, idempotencyKey: `key-${id}`, productId: `product-${shopId}`, packageId: `package-${shopId}`, customerId, status: "PICKED_UP",
    productNameFi: "Test", productNameEn: "Test", packageLabelFi: "Test", packageLabelEn: "Test", quantity: 1, volumeMl: 5000, itemSubtotalCents: 1000,
    fulfillmentDate, fulfillmentMethod: "PICKUP", customerName: "Snapshot name", mobile: "+358401234567", locale: "fi", createdAt, updatedAt: createdAt, ...values,
  });
}

/** A customer whose only order was picked up on `lastOrderDate`. */
async function insertCustomer(id: string, lastOrderDate: string, values: Partial<typeof customers.$inferInsert> = {}) {
  await database.insert(customers).values({ id, shopId: "shop-main", name: `Name of ${id}`, email: `${id}@example.test`, createdAt, updatedAt: createdAt, ...values });
  await insertOrder(`order-${id}`, id, lastOrderDate, { shopId: values.shopId ?? "shop-main" });
}

/** Runs the script in this process and returns the JSON reports it printed. */
async function runScript(...args: string[]) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  log.mockClear();
  connections.opened = [];
  process.argv = ["node", "scripts/customer-retention.ts", ...args];
  vi.resetModules();
  await import("../scripts/customer-retention");
  return log.mock.calls.map(([line]) => JSON.parse(line as string));
}

const selected = async (...args: string[]) => (await runScript(...args))[0].eligible.map((row: { customerId: string }) => row.customerId);
const anonymizedIds = async () => (await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.anonymized"))).map((entry) => entry.entityId);

describe("retention script target (#792)", () => {
  it.each(["--dry-run", "--apply"])("refuses a remote database outside production mode before connecting (%s)", async (mode) => {
    vi.stubEnv("TURSO_DATABASE_URL", remoteUrl);
    vi.stubEnv("TURSO_AUTH_TOKEN", token);
    await insertCustomer("old", "2020-08-01");

    await expect(runScript(mode)).rejects.toThrow(/require production mode/);

    expect(connections.opened).toEqual([]);
    expect(await anonymizedIds()).toEqual([]);
  });

  it.each([["NODE_ENV", "production"], ["RELEASE_PREFLIGHT", "true"]])("runs against a remote database with %s=%s and names the host, never the token", async (key, value) => {
    vi.stubEnv("TURSO_DATABASE_URL", remoteUrl);
    vi.stubEnv("TURSO_AUTH_TOKEN", token);
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-signing-secret-of-at-least-32-characters");
    vi.stubEnv("BETTER_AUTH_URL", PRODUCTION_ORIGIN);
    vi.stubEnv(key, value);
    await insertCustomer("old", "2020-08-01");

    const reports = await runScript("--apply");

    expect(connections.opened).toEqual([{ url: remoteUrl, authToken: token }]);
    expect(reports).toMatchObject([{ target: "example.turso.io", mode: "apply" }, { anonymizedCount: 1 }]);
    expect(JSON.stringify(reports)).not.toContain(token);
  });

  it.each([[[]], [["--dry-run", "--apply"]]])("needs exactly one mode, not %j", async (args) => {
    await expect(runScript(...args)).rejects.toThrow(/one mode/);
    expect(connections.opened).toEqual([]);
  });
});

describe("retention script and other old data (#1194)", () => {
  it("shows the numbers in a trial run, and deletes only with --apply and only in this shop", async () => {
    for (const shopId of ["shop-main", "shop-other"]) {
      await database.insert(requestLimitKeys).values({ shopId, day: "2020-01-01", key: `key-${shopId}` });
      await database.insert(requestLimits).values(["one", "two"].map((visitorHash) => ({ shopId, day: "2020-01-01", kind: "example", visitorHash, windowStart: createdAt, count: 1 })));
    }
    const shopsLeft = async () => [await database.select().from(requestLimits), await database.select().from(requestLimitKeys)].map((rows) => rows.map(({ shopId }) => shopId).toSorted());

    expect(await runScript("--dry-run")).toMatchObject([{ mode: "dry-run", eligibleCount: 0, oldData: { requestCounts: 2 } }]);
    expect(await shopsLeft()).toEqual([["shop-main", "shop-main", "shop-other", "shop-other"], ["shop-main", "shop-other"]]);
    expect(await database.select().from(auditEntries)).toEqual([]);

    expect(await runScript("--apply")).toMatchObject([{ oldData: { requestCounts: 2 } }, { deletedOldData: { requestCounts: 2 } }]);
    expect(await shopsLeft()).toEqual([["shop-other", "shop-other"], ["shop-other"]]);
    expect(await database.select().from(auditEntries)).toMatchObject([{ shopId: "shop-main", actor: "system", action: "data.cleaned_up" }]);
    expect(await runScript("--apply")).toMatchObject([{ oldData: { requestCounts: 0 } }]);
  });
});

describe("retention script batches (#731)", () => {
  it("continues with the next customers, oldest first, until none are left", async () => {
    await insertCustomer("done", "2019-08-01", { name: "Anonymized customer", mobile: "ANONYMIZED-done", email: null });
    await insertCustomer("newest", "2021-08-01", { mobile: "+358401111111" });
    await insertCustomer("tie-b", "2020-08-01");
    await insertCustomer("tie-a", "2020-08-01", { mobile: "+358402222222" });
    await insertCustomer("foreign", "2018-08-01", { shopId: "shop-other" });
    const untouched = () => database.select().from(customers).where(eq(customers.shopId, "shop-other"));
    const before = { orders: await database.select().from(orders).orderBy(asc(orders.id)), foreign: await untouched() };

    for (const expected of ["tie-a", "tie-b", "newest"]) {
      expect(await selected("--dry-run", "--batch-limit=1")).toEqual([expected]);
      const [report, result] = await runScript("--apply", "--batch-limit=1");
      expect(report).toMatchObject({ target: connections.databaseUrl, eligible: [{ customerId: expected }] });
      expect(result).toEqual({ recheckedCount: 1, anonymizedCount: 1 });
    }

    expect(await selected("--dry-run")).toEqual([]);
    expect(await runScript("--apply")).toMatchObject([{ eligibleCount: 0 }]);
    expect((await anonymizedIds()).sort()).toEqual(["newest", "tie-a", "tie-b"]);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "done") })).toMatchObject({ version: 1, updatedAt: createdAt });
    expect({ orders: await database.select().from(orders).orderBy(asc(orders.id)), foreign: await untouched() }).toEqual(before);
  });

  it("leaves out customers who got a hold or a new order after they were selected", async () => {
    for (const id of ["held", "ordered", "free"]) await insertCustomer(id, "2020-08-01");
    connections.beforeTransaction = async () => {
      await setCustomerRetentionHold(database, "held", "admin", "2099-01-01T00:00:00.000Z", "Dispute");
      await insertOrder("new", "ordered", "2099-08-01", { status: "NEW" });
    };

    const [report, result] = await runScript("--apply");

    expect(report.eligibleCount).toBe(3);
    expect(result).toEqual({ recheckedCount: 1, anonymizedCount: 1 });
    expect(await anonymizedIds()).toEqual(["free"]);
  });
});
