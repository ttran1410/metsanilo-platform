import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { routeDatabase } = vi.hoisted(() => ({
  routeDatabase: vi.fn(),
}));

vi.mock("@/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db/client")>();
  return { ...actual, db: routeDatabase };
});

import { PUT as saveThemeDraft } from "@/app/api/admin/storefront-theme/route";
import { POST as publishThemeDraft } from "@/app/api/admin/storefront-theme/drafts/[draftId]/publish/route";
import { POST as rollbackThemeVersion } from "@/app/api/admin/storefront-theme/versions/[versionId]/rollback/route";
import { createDatabaseConnection, type Database } from "@/db/client";
import { authAccounts, authUsers, auditEntries, shops, storefrontThemeVersions, users } from "@/db/schema";
import { hashPassword } from "@/domain/passwords";
import { publishStorefrontThemeDraft, saveStorefrontThemeDraft } from "@/domain/storefront-themes";
import { createBetterAuthInstance, resetBetterAuthForTests } from "@/lib/better-auth";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-storefront-theme-api-test-"));
const shopId = "shop-theme-api";
const adminId = "theme-admin";
const adminEmail = "theme-admin@example.fi";
const adminPassword = "Password123!";
const classic = (themeKey: string) => ({ lookKey: "classic", themeKey });
let database: Database;
let closeDatabase: () => void;
let auth: ReturnType<typeof createBetterAuthInstance>;

function memberRequest(url: string, correlationId: string, cookie: string, body?: unknown) {
  return new Request(url, {
    method: "POST",
    headers: {
      cookie,
      origin: "http://localhost",
      "x-correlation-id": correlationId,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn() {
  const response = await auth.handler(new Request("http://localhost:3000/api/auth/better/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword, rememberMe: false }),
  }));
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect(response.status).toBe(200);
  expect(cookie).toContain("better-auth.session_token=");
  return cookie;
}

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = shopId;
  process.env.BETTER_AUTH_URL = "http://localhost:3000/api/auth/better";
  process.env.BETTER_AUTH_SECRET = "test-only-better-auth-secret-at-least-32-characters";
  resetEnvForTests();
  resetBetterAuthForTests();

  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  routeDatabase.mockReturnValue(database);

  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: shopId,
    slug: "theme-api",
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
  const now = new Date();
  await database.insert(users).values({
    id: adminId,
    shopId,
    username: adminEmail,
    email: adminEmail,
    mustChangePassword: false,
    displayName: "Theme Admin",
    role: "ADMIN",
    active: true,
    createdAt: now.toISOString(),
  });
  await database.insert(authUsers).values({
    id: adminId,
    name: "Theme Admin",
    email: adminEmail,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  });
  await database.insert(authAccounts).values({
    id: `credential-${adminId}`,
    accountId: adminId,
    providerId: "credential",
    userId: adminId,
    password: hashPassword(adminPassword),
    createdAt: now,
    updatedAt: now,
  });
  auth = createBetterAuthInstance({ database });
});

afterEach(() => {
  closeDatabase?.();
  routeDatabase.mockReset();
  resetBetterAuthForTests();
  resetEnvForTests();
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("storefront theme member routes", () => {
  it("publishes through the authenticated route and returns the persisted state", async () => {
    const cookie = await signIn();
    const first = await saveStorefrontThemeDraft(database, classic("nordic-ink"), adminEmail);
    await publishStorefrontThemeDraft(database, first.id, classic("nordic-ink"), adminEmail);
    const draft = await saveStorefrontThemeDraft(database, classic("berry-season"), adminEmail);
    const correlationId = "11111111-1111-4111-8111-111111111111";

    const response = await publishThemeDraft(
      memberRequest(`http://localhost/api/admin/storefront-theme/drafts/${draft.id}/publish`, correlationId, cookie, classic("berry-season")),
      { params: Promise.resolve({ draftId: draft.id }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    const body = await response.json();
    expect(body.correlationId).toBe(correlationId);
    expect(body.data).toMatchObject({
      publishedTheme: "berry-season",
      draft: null,
      versions: [
        expect.objectContaining({ id: draft.id, status: "PUBLISHED", publishedByName: "Theme Admin" }),
        expect.objectContaining({ id: first.id, status: "SUPERSEDED" }),
        expect.objectContaining({ version: 0, themeKey: "forest-harvest", status: "SUPERSEDED", publishedByName: null }),
      ],
    });

    const shop = await database.query.shops.findFirst({ where: eq(shops.id, shopId) });
    const versions = await database.select().from(storefrontThemeVersions).where(eq(storefrontThemeVersions.shopId, shopId));
    const audit = await database.select().from(auditEntries).where(
      and(eq(auditEntries.shopId, shopId), eq(auditEntries.action, "theme.published")),
    );
    expect(shop?.storefrontTheme).toBe("berry-season");
    expect(versions.find((version) => version.id === draft.id)?.status).toBe("PUBLISHED");
    expect(versions.find((version) => version.id === first.id)?.status).toBe("SUPERSEDED");
    expect(audit.map((entry) => entry.entityId)).toEqual(expect.arrayContaining([first.id, draft.id]));
  });

  it("rolls back through the authenticated route and returns the new published version", async () => {
    const cookie = await signIn();
    const first = await saveStorefrontThemeDraft(database, classic("nordic-ink"), adminEmail);
    await publishStorefrontThemeDraft(database, first.id, classic("nordic-ink"), adminEmail);
    const second = await saveStorefrontThemeDraft(database, classic("berry-season"), adminEmail);
    await publishStorefrontThemeDraft(database, second.id, classic("berry-season"), adminEmail);
    const correlationId = "22222222-2222-4222-8222-222222222222";

    const response = await rollbackThemeVersion(
      memberRequest(`http://localhost/api/admin/storefront-theme/versions/${first.id}/rollback`, correlationId, cookie),
      { params: Promise.resolve({ versionId: first.id }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    const body = await response.json();
    expect(body.correlationId).toBe(correlationId);
    expect(body.data).toMatchObject({
      publishedTheme: "nordic-ink",
      draft: null,
      versions: [
        expect.objectContaining({ themeKey: "nordic-ink", status: "PUBLISHED" }),
        expect.objectContaining({ id: second.id, status: "SUPERSEDED" }),
        expect.objectContaining({ id: first.id, status: "SUPERSEDED" }),
        expect.objectContaining({ version: 0, status: "SUPERSEDED" }),
      ],
    });

    const shop = await database.query.shops.findFirst({ where: eq(shops.id, shopId) });
    const audit = await database.select().from(auditEntries).where(
      and(eq(auditEntries.shopId, shopId), eq(auditEntries.action, "theme.rolled_back")),
    );
    expect(shop?.storefrontTheme).toBe("nordic-ink");
    expect(audit).toHaveLength(1);
  });

  it("preserves authentication, path validation, and stale-draft error contracts", async () => {
    const cookie = await signIn();
    const correlationId = "33333333-3333-4333-8333-333333333333";
    const unauthenticated = await publishThemeDraft(
      new Request("http://localhost:3000/api/admin/storefront-theme/drafts/00000000-0000-4000-8000-000000000003/publish", {
        method: "POST",
      }),
      { params: Promise.resolve({ draftId: "00000000-0000-4000-8000-000000000003" }) },
    );
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toMatchObject({ code: "UNAUTHORIZED" });

    const invalidPath = await publishThemeDraft(
      memberRequest("http://localhost:3000/api/admin/storefront-theme/drafts/not-a-uuid/publish", correlationId, cookie, classic("nordic-ink")),
      { params: Promise.resolve({ draftId: "not-a-uuid" }) },
    );
    expect(invalidPath.status).toBe(422);
    expect(await invalidPath.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId });

    const staleDraft = await publishThemeDraft(
      memberRequest("http://localhost:3000/api/admin/storefront-theme/drafts/00000000-0000-4000-8000-000000000004/publish", correlationId, cookie, classic("nordic-ink")),
      { params: Promise.resolve({ draftId: "00000000-0000-4000-8000-000000000004" }) },
    );
    expect(staleDraft.status).toBe(409);
    expect(await staleDraft.json()).toMatchObject({ code: "STALE_VERSION", correlationId });
  });

  it("needs the reviewed theme and refuses another one in the draft (#809)", async () => {
    const cookie = await signIn();
    const draft = await saveStorefrontThemeDraft(database, classic("nordic-ink"), adminEmail);
    await saveStorefrontThemeDraft(database, classic("berry-season"), "colleague@example.fi");
    const publish = (body: unknown) => publishThemeDraft(
      memberRequest(`http://localhost:3000/api/admin/storefront-theme/drafts/${draft.id}/publish`, "55555555-5555-4555-8555-555555555555", cookie, body),
      { params: Promise.resolve({ draftId: draft.id }) },
    );

    for (const body of [{}, null, { themeKey: "berry-season" }, { lookKey: "kirkas", themeKey: "berry-season" }, classic("neon")]) {
      const refused = await publish(body);
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }
    const stale = await publish(classic("nordic-ink"));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_VERSION" });
    expect((await database.query.shops.findFirst({ where: eq(shops.id, shopId) }))?.storefrontTheme).toBe("forest-harvest");
    expect((await publish(classic("berry-season"))).status).toBe(200);
  });

  it("requires theme.manage for member route publication", async () => {
    const cookie = await signIn();
    await database.update(users).set({ role: "STAFF" }).where(eq(users.id, adminId));

    const response = await publishThemeDraft(
      memberRequest("http://localhost:3000/api/admin/storefront-theme/drafts/00000000-0000-4000-8000-000000000005/publish", "44444444-4444-4444-8444-444444444444", cookie),
      { params: Promise.resolve({ draftId: "00000000-0000-4000-8000-000000000005" }) },
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
  });

  it("saves a draft only for theme.manage, and only a look with one of its own themes (#1140)", async () => {
    const cookie = await signIn();
    const save = (body: unknown, as = cookie) => saveThemeDraft(new Request("http://localhost:3000/api/admin/storefront-theme", {
      method: "PUT", headers: { cookie: as, origin: "http://localhost:3000", "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const drafts = () => database.select().from(storefrontThemeVersions).where(eq(storefrontThemeVersions.status, "DRAFT"));

    expect((await save(classic("nordic-ink"), "")).status).toBe(401);
    for (const body of [null, {}, { themeKey: "nordic-ink" }, { lookKey: "kirkas", themeKey: "nordic-ink" }, classic("neon")]) {
      const refused = await save(body);
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }
    // STAFF may read settings, and so this state, but not change it.
    await database.update(users).set({ role: "STAFF" }).where(eq(users.id, adminId));
    expect((await save(classic("nordic-ink"))).status).toBe(403);
    expect(await drafts()).toEqual([]);

    await database.update(users).set({ role: "ADMIN" }).where(eq(users.id, adminId));
    expect((await save(classic("nordic-ink"))).status).toBe(200);
    expect(await drafts()).toMatchObject([{ lookKey: "classic", themeKey: "nordic-ink", createdBy: adminId }]);
  });
});
