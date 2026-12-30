import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, shops, storefrontThemeVersions } from "@/db/schema";
import {
  discardStorefrontThemeDraft,
  getStorefrontThemeState,
  publishStorefrontThemeDraft,
  resolveStorefrontTheme,
  rollbackStorefrontTheme,
  saveStorefrontThemeDraft,
} from "@/domain/storefront-themes";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-storefront-theme-test-"));
let database: Database;
let closeDatabase: () => void;

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-theme";
  resetEnvForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: "shop-theme",
    slug: "theme",
    nameFi: "Metsänilo",
    nameEn: "Metsanilo",
    timezone: "Europe/Helsinki",
    pickupNameFi: "Nouto",
    pickupNameEn: "Pickup",
    pickupAddress: "Torikatu 1",
    pickupInstructionsFi: "Ohje",
    pickupInstructionsEn: "Instructions",
    pickupTime: "20:00",
  });
});

afterEach(() => closeDatabase?.());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("controlled storefront theme lifecycle", () => {
  it("keeps a saved draft separate from the published shop theme", async () => {
    const draft = await saveStorefrontThemeDraft(database, "nordic-ink", "admin@example.fi");
    const state = await getStorefrontThemeState(database);
    const shop = await database.query.shops.findFirst();

    expect(draft.version).toBe(1);
    expect(state.publishedTheme).toBe("forest-harvest");
    expect(state.draft?.themeKey).toBe("nordic-ink");
    expect(shop?.storefrontTheme).toBe("forest-harvest");
  });

  it("publishes the exact draft and records an audited version", async () => {
    const draft = await saveStorefrontThemeDraft(database, "berry-season", "manager@example.fi");
    await publishStorefrontThemeDraft(database, draft.id, "berry-season", "manager@example.fi");

    const state = await getStorefrontThemeState(database);
    const events = await database.select().from(auditEntries);
    expect(state.publishedTheme).toBe("berry-season");
    expect(state.draft).toBeNull();
    expect(state.versions[0]).toMatchObject({ version: 1, themeKey: "berry-season", status: "PUBLISHED" });
    expect(events.some((event) => event.action === "theme.published")).toBe(true);
  });

  it("rolls back by publishing a new version and preserves history", async () => {
    const first = await saveStorefrontThemeDraft(database, "nordic-ink", "admin@example.fi");
    await publishStorefrontThemeDraft(database, first.id, "nordic-ink", "admin@example.fi");
    const second = await saveStorefrontThemeDraft(database, "berry-season", "admin@example.fi");
    await publishStorefrontThemeDraft(database, second.id, "berry-season", "admin@example.fi");
    await rollbackStorefrontTheme(database, first.id, "admin@example.fi");

    const state = await getStorefrontThemeState(database);
    expect(state.publishedTheme).toBe("nordic-ink");
    expect(state.versions[0]).toMatchObject({ version: 3, themeKey: "nordic-ink", status: "PUBLISHED" });
    expect(state.versions.map((version) => version.version)).toEqual([3, 2, 1, 0]);
    const events = await database.select().from(auditEntries);
    expect(events.some((event) => event.action === "theme.rolled_back")).toBe(true);
  });

  it("goes back to the look from before the very first publish, which is recorded once", async () => {
    await database.update(shops).set({ storefrontTheme: "arctic-mist" });
    const draft = await saveStorefrontThemeDraft(database, "nordic-ink", "admin@example.fi");
    await publishStorefrontThemeDraft(database, draft.id, "nordic-ink", "admin@example.fi");

    const [live, before, ...rest] = (await getStorefrontThemeState(database)).versions;
    expect(rest).toEqual([]);
    expect(live).toMatchObject({ themeKey: "nordic-ink", status: "PUBLISHED" });
    expect(before).toMatchObject({ themeKey: "arctic-mist", status: "SUPERSEDED", publishedAt: null, publishedByName: null });

    await rollbackStorefrontTheme(database, before.id, "admin@example.fi");
    const next = await saveStorefrontThemeDraft(database, "berry-season", "admin@example.fi");
    await publishStorefrontThemeDraft(database, next.id, "berry-season", "admin@example.fi");
    expect((await getStorefrontThemeState(database)).versions.map(({ version, themeKey }) => [version, themeKey])).toEqual([
      [3, "berry-season"], [2, "arctic-mist"], [1, "nordic-ink"], [0, "arctic-mist"],
    ]);
  });

  it("refuses to publish a theme a colleague chose after the review, and changes nothing (#809)", async () => {
    const mine = await saveStorefrontThemeDraft(database, "nordic-ink", "first@example.fi");
    const theirs = await saveStorefrontThemeDraft(database, "berry-season", "second@example.fi");
    expect(theirs.id).toBe(mine.id);
    const rows = await database.select().from(storefrontThemeVersions);
    const events = await database.select().from(auditEntries);

    await expect(publishStorefrontThemeDraft(database, mine.id, "nordic-ink", "first@example.fi")).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    expect(await database.select().from(storefrontThemeVersions)).toEqual(rows);
    expect(await database.select().from(auditEntries)).toEqual(events);
    expect((await getStorefrontThemeState(database)).publishedTheme).toBe("forest-harvest");
  });

  it("publishes when both people chose the same theme, and only once", async () => {
    const draft = await saveStorefrontThemeDraft(database, "nordic-ink", "first@example.fi");
    await saveStorefrontThemeDraft(database, "nordic-ink", "second@example.fi");
    await publishStorefrontThemeDraft(database, draft.id, "nordic-ink", "first@example.fi");
    await expect(publishStorefrontThemeDraft(database, draft.id, "nordic-ink", "second@example.fi")).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect((await getStorefrontThemeState(database)).versions.map(({ version }) => version)).toEqual([1, 0]);
  });

  it("keeps the draft when the audit entry of a discard fails", async () => {
    const draft = await saveStorefrontThemeDraft(database, "nordic-ink", "admin@example.fi");
    await database.run(sql`create trigger refuse_audit before insert on audit_entries begin select raise(abort, 'refused'); end`);
    await expect(discardStorefrontThemeDraft(database, draft.id, "admin@example.fi")).rejects.toThrow();
    expect((await getStorefrontThemeState(database)).draft?.id).toBe(draft.id);

    await database.run(sql`drop trigger refuse_audit`);
    await discardStorefrontThemeDraft(database, draft.id, "admin@example.fi");
    expect((await getStorefrontThemeState(database)).draft).toBeNull();
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "theme.draft_discarded"))).toHaveLength(1);
  });

  it("falls back safely when a persisted or preview key is unknown", () => {
    expect(resolveStorefrontTheme("unknown-theme")).toBe("forest-harvest");
    expect(resolveStorefrontTheme("nordic-ink")).toBe("nordic-ink");
  });
});
