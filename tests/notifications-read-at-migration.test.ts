import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, notificationReads, notifications, users } from "@/db/schema";
import { listNotifications, markNotificationReadState } from "@/domain/notifications";
import { resetEnvForTests } from "@/lib/env";

// The notifications_drop_shared_read_at migration drops the legacy shared notifications.read_at column (#514).
const directory = mkdtempSync(join(tmpdir(), "metsanilo-read-at-migration-"));
const migrationsBeforeDrop = join(directory, "drizzle-before-drop");
const databaseUrl = `file:${join(directory, "read-at.db")}`;
const firstUser = "read-at-first-user";
const secondUser = "read-at-second-user";
let database: Database;
let closeDatabase: () => void;

function copyMigrationsBeforeDrop() {
  mkdirSync(join(migrationsBeforeDrop, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const drop = journal.entries.find((entry) => entry.tag.endsWith("_notifications_drop_shared_read_at"));
  if (!drop) throw new Error("notifications_drop_shared_read_at migration not found");
  const entries = journal.entries.filter((entry) => entry.idx < drop.idx);
  writeFileSync(join(migrationsBeforeDrop, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) copyFileSync(join(process.cwd(), "drizzle", `${entry.tag}.sql`), join(migrationsBeforeDrop, `${entry.tag}.sql`));
}

async function preservedState() {
  return {
    notifications: await database.all(sql`SELECT id, shop_id, event_key, category, title, body, order_id, created_at FROM notifications ORDER BY id`),
    reads: await database.select().from(notificationReads).orderBy(notificationReads.id),
    audits: await database.select().from(auditEntries).orderBy(auditEntries.id),
  };
}

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  copyMigrationsBeforeDrop();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: migrationsBeforeDrop });

  // Raw SQL: the current schema lists shops columns that later migrations add.
  await database.run(sql`INSERT INTO shops (id, slug, name_fi, name_en, timezone, active, pickup_name_fi, pickup_name_en, pickup_address, pickup_instructions_fi, pickup_instructions_en, pickup_time) VALUES
    ('shop-main', 'main', 'Pää', 'Main', 'Europe/Helsinki', 1, 'Nouto', 'Pickup', 'Torikatu 1', 'Ohje', 'Instructions', '20:00'),
    ('shop-other', 'other', 'Muu', 'Other', 'Europe/Helsinki', 1, 'Nouto', 'Pickup', 'Torikatu 1', 'Ohje', 'Instructions', '20:00')`);
  await database.insert(users).values([
    { id: firstUser, shopId: "shop-main", displayName: "First", role: "STAFF", createdAt: "2026-08-01T00:00:00.000Z" },
    { id: secondUser, shopId: "shop-main", displayName: "Second", role: "STAFF", createdAt: "2026-08-01T00:00:00.000Z" },
  ]);
  // Rows as production holds them before the drop, including legacy shared reads.
  await database.run(sql`INSERT INTO notifications (id, shop_id, event_key, category, title, body, order_id, read_at, created_at) VALUES
    ('legacy-read', 'shop-main', 'legacy-read', 'NEW_ORDER', 'New reservation', 'Order body', 'order-1', '2026-08-20T10:00:00.000Z', '2026-08-20T09:00:00.000Z'),
    ('never-read', 'shop-main', 'never-read', 'READY_REVIEW', 'Review ready', 'Review body', NULL, NULL, '2026-08-21T09:00:00.000Z'),
    ('other-shop', 'shop-other', 'other-shop', 'NEW_ORDER', 'Other shop', 'Other body', 'order-2', '2026-08-20T10:00:00.000Z', '2026-08-20T09:00:00.000Z')`);
  await database.insert(notificationReads).values([
    { id: "first-legacy-read", shopId: "shop-main", notificationId: "legacy-read", userId: firstUser, readAt: "2026-08-20T11:00:00.000Z" },
    { id: "second-legacy-read", shopId: "shop-main", notificationId: "legacy-read", userId: secondUser, readAt: "2026-08-20T12:00:00.000Z" },
    { id: "second-never-read", shopId: "shop-main", notificationId: "never-read", userId: secondUser, readAt: "2026-08-21T12:00:00.000Z" },
  ]);
  await database.insert(auditEntries).values({ id: "audit-read", shopId: "shop-main", actor: firstUser, action: "notification.marked_read", entityType: "notification", entityId: "legacy-read", detailsJson: "{}", createdAt: "2026-08-20T11:00:00.000Z" });
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("notifications_drop_shared_read_at migration", () => {
  it("drops only the legacy column and keeps notification history, personal reads, order links and audits", async () => {
    const before = await preservedState();

    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

    const columns = (await database.all<{ name: string }>(sql`PRAGMA table_info(notifications)`)).map((column) => column.name);
    expect(columns).toEqual(["id", "shop_id", "event_key", "category", "title", "body", "order_id", "created_at"]);
    const indexes = (await database.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notifications' AND sql IS NOT NULL`)).map((index) => index.name);
    expect(indexes).toEqual(["notifications_shop_event_unique"]);
    expect(await preservedState()).toEqual(before);
    expect(before.notifications).toHaveLength(3);
    expect(before.reads).toHaveLength(3);
    expect(await database.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
  });

  it("keeps read state personal on the migrated schema", async () => {
    const unreadIds = async (actorId: string) => (await listNotifications(database, { state: "UNREAD" }, { actorId })).items.map((item) => item.id);
    expect(await unreadIds(firstUser)).toEqual(["never-read"]);
    expect(await unreadIds(secondUser)).toEqual([]);

    await markNotificationReadState(database, "legacy-read", false, "first@example.fi", firstUser);
    const legacyReaders = await database.select({ userId: notificationReads.userId }).from(notificationReads).where(eq(notificationReads.notificationId, "legacy-read"));
    expect(legacyReaders).toEqual([{ userId: secondUser }]);

    await markNotificationReadState(database, "never-read", true, "first@example.fi", firstUser);
    expect(await database.select().from(notificationReads).where(and(eq(notificationReads.notificationId, "never-read"), eq(notificationReads.userId, firstUser)))).toHaveLength(1);
    expect(await unreadIds(firstUser)).toEqual(["legacy-read"]);
    expect(await unreadIds(secondUser)).toEqual([]);

    await database.insert(notifications).values({ id: "after-drop", shopId: "shop-main", eventKey: "after-drop", category: "NEW_ORDER", title: "New", body: "Body", createdAt: "2026-08-22T09:00:00.000Z" });
    await markNotificationReadState(database, "after-drop", true, "first@example.fi", firstUser);
    const afterDropReaders = await database.select({ userId: notificationReads.userId }).from(notificationReads).where(eq(notificationReads.notificationId, "after-drop"));
    expect(afterDropReaders).toEqual([{ userId: firstUser }]);
    expect(await unreadIds(secondUser)).toEqual(["after-drop"]);
  });
});
