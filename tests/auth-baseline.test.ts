import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, authAccounts, authSessions, authUsers, shops, userPermissions, users } from "@/db/schema";
import { createUser, currentUser, hasUserPermission } from "@/domain/access";
import { hashPassword, PASSWORD_RULE } from "@/domain/passwords";
import { createBetterAuthInstance, resetBetterAuthForTests } from "@/lib/better-auth";
import { reconcileBootstrapAdmin, revokeSessionById, touchBetterAuthSession } from "@/lib/auth-integration";
import { resetEnvForTests } from "@/lib/env";
import { POST as changePassword } from "@/app/api/auth/change-password/route";
import { GET as betterAuthGet, POST as betterAuthPost } from "@/app/api/auth/better/[...all]/route";
import { POST as touchSession, DELETE as deleteSession } from "@/app/api/auth/session/route";
import { GET as adminSessionList, DELETE as adminSessionRevoke } from "@/app/api/admin/users/[id]/sessions/route";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-auth-test-"));
let database: Database;
let closeDatabase: () => void;
let auth: ReturnType<typeof createBetterAuthInstance>;
let sequence = 0;

beforeEach(async () => {
  sequence += 1;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, `auth-${sequence}.db`)}`;
  process.env.SHOP_ID = "shop-main";
  process.env.BETTER_AUTH_URL = "http://localhost:3000/api/auth/better";
  process.env.BETTER_AUTH_SECRET = "test-only-better-auth-secret-at-least-32-characters";
  resetEnvForTests();
  resetDatabaseForTests();
  resetBetterAuthForTests();
  const connection = createDatabaseConnection(process.env.TURSO_DATABASE_URL);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    { id: "shop-main", slug: "main", nameFi: "Pääkauppa", nameEn: "Main", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" },
    { id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" },
  ]);
  auth = createBetterAuthInstance({ database });
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => {
  resetDatabaseForTests();
  resetBetterAuthForTests();
  closeDatabase();
});

async function provision(id: string, shopId = "shop-main", active = true, role: "ADMIN" | "MANAGER" | "STAFF" = "ADMIN") {
  const email = `${id}@example.test`;
  const now = new Date();
  const password = "Password123!";
  const passwordHash = hashPassword(password);
  await database.insert(users).values({ id, shopId, username: email, email, mustChangePassword: false, displayName: id, role, active, createdAt: now.toISOString() });
  await database.insert(authUsers).values({ id, name: id, email, emailVerified: false, createdAt: now, updatedAt: now });
  await database.insert(authAccounts).values({ id: `credential-${id}`, accountId: id, providerId: "credential", userId: id, password: passwordHash, createdAt: now, updatedAt: now });
  return { email, password };
}

async function signIn(email: string, password: string, instance = auth) {
  const response = await instance.handler(new Request("http://localhost:3000/api/auth/better/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ email, password, rememberMe: false }),
  }));
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

describe("Better Auth baseline", () => {
  it("enforces the 60-minute idle timeout and throttles explicit activity touches", async () => {
    const credentials = await provision("phase4-idle");
    const signedIn = await signIn(credentials.email, credentials.password);
    const session = (await database.select().from(authSessions))[0];
    expect(session).toBeDefined();

    const now = new Date();
    await database.update(authSessions).set({
      createdAt: new Date(now.getTime() - 4 * 60 * 60 * 1000),
      lastActivityAt: new Date(now.getTime() - 59 * 60 * 1000),
      expiresAt: new Date(now.getTime() + 4 * 60 * 60 * 1000),
    }).where(eq(authSessions.id, session!.id));

    await expect(currentUser(database, new Request("http://localhost:3000/admin", { headers: { cookie: signedIn.cookie } }), now)).resolves.toMatchObject({ id: "phase4-idle" });

    const touched = await touchSession(new Request("http://localhost:3000/api/auth/session", {
      method: "POST",
      headers: { cookie: signedIn.cookie, origin: "http://localhost:3000" },
    }));
    expect(touched.status).toBe(200);
    const afterTouch = (await database.select().from(authSessions))[0];
    expect(afterTouch?.lastActivityAt).not.toBeNull();

    const throttledActivity = new Date(Date.now() - 30 * 1000);
    await database.update(authSessions).set({ lastActivityAt: throttledActivity }).where(eq(authSessions.id, session!.id));
    const throttled = await touchSession(new Request("http://localhost:3000/api/auth/session", {
      method: "POST",
      headers: { cookie: signedIn.cookie, origin: "http://localhost:3000" },
    }));
    expect(throttled.status).toBe(200);
    expect((await database.select().from(authSessions))[0]?.lastActivityAt?.getTime()).toBe(throttledActivity.getTime());

    await database.update(authSessions).set({ lastActivityAt: new Date(Date.now() - 61 * 60 * 1000) }).where(eq(authSessions.id, session!.id));
    await expect(currentUser(database, new Request("http://localhost:3000/admin", { headers: { cookie: signedIn.cookie } }), now)).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("audits self current-session revocation and clears the session row", async () => {
    const credentials = await provision("phase4-revoke-current");
    const signedIn = await signIn(credentials.email, credentials.password);
    const response = await deleteSession(new Request("http://localhost:3000/api/auth/session", {
      method: "DELETE",
      headers: { cookie: signedIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "current" }),
    }));
    expect(response.status).toBe(200);
    expect(await database.select().from(authSessions)).toHaveLength(0);
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "phase4-revoke-current"));
    expect(audits.map((entry) => entry.action)).toContain("user.session_revoked");
  });

  it("answers 401 only when the session is gone, not when it could not be read (#1121)", async () => {
    const credentials = await provision("sign-out-unreadable");
    const { cookie } = await signIn(credentials.email, credentials.password);
    const signOut = () => deleteSession(new Request("http://localhost:3000/api/auth/session", {
      method: "DELETE",
      headers: { cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "current" }),
    }));
    const { name } = getTableConfig(authSessions);
    await database.run(sql.raw(`ALTER TABLE ${name} RENAME TO unreadable`));
    const failed = await signOut();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ code: "INTERNAL_ERROR" });
    await database.run(sql.raw(`ALTER TABLE unreadable RENAME TO ${name}`));
    expect(await database.select().from(authSessions)).toHaveLength(1);

    expect((await signOut()).status).toBe(200);
    expect((await signOut()).status).toBe(401);
  });

  it("rejects cookie mutation requests without an Origin header", async () => {
    const credentials = await provision("phase4-origin");
    const signedIn = await signIn(credentials.email, credentials.password);
    const response = await touchSession(new Request("http://localhost:3000/api/auth/session", {
      method: "POST",
      headers: { cookie: signedIn.cookie },
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns 422 for malformed self-session commands", async () => {
    const credentials = await provision("phase4-invalid-command");
    const signedIn = await signIn(credentials.email, credentials.password);
    const response = await deleteSession(new Request("http://localhost:3000/api/auth/session", {
      method: "DELETE",
      headers: { cookie: signedIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "unknown" }),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
  });

  it("returns 404 for an admin session target outside the active shop", async () => {
    const actor = await provision("phase4-foreign-404-actor");
    await provision("phase4-foreign-404-target", "shop-other", true, "STAFF");
    const signedIn = await signIn(actor.email, actor.password);
    const response = await adminSessionRevoke(new Request("http://localhost:3000/api/admin/users/phase4-foreign-404-target/sessions", {
      method: "DELETE",
      headers: { cookie: signedIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "all" }),
    }), { params: Promise.resolve({ id: "phase4-foreign-404-target" }) });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  });


  it("allows an ADMIN to list and revoke one target session", async () => {
    const actor = await provision("phase4-admin-actor");
    const target = await provision("phase4-admin-target", "shop-main", true, "STAFF");
    const actorSignIn = await signIn(actor.email, actor.password);
    const targetSignIn = await signIn(target.email, target.password);
    const targetSession = (await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-admin-target")))[0];

    const listed = await adminSessionList(new Request("http://localhost:3000/api/admin/users/phase4-admin-target/sessions", { headers: { cookie: actorSignIn.cookie } }), {
      params: Promise.resolve({ id: "phase4-admin-target" }),
    });
    expect(listed.status).toBe(200);
    expect((await listed.json()).data).toEqual(expect.arrayContaining([expect.objectContaining({ id: targetSession!.id })]));

    const revoked = await adminSessionRevoke(new Request("http://localhost:3000/api/admin/users/phase4-admin-target/sessions", {
      method: "DELETE",
      headers: { cookie: actorSignIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "single", sessionId: targetSession!.id, reason: "Test revoke" }),
    }), { params: Promise.resolve({ id: "phase4-admin-target" }) });
    expect(revoked.status).toBe(200);
    expect(await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-admin-target"))).toHaveLength(0);
    expect((await revoked.json()).data).toMatchObject({ affectedCount: 1, sessionId: targetSession!.id });
    expect(targetSignIn.cookie).toContain("better-auth.session_token=");
  });

  it("revokes all target sessions atomically and records an audit event", async () => {
    const actor = await provision("phase4-all-actor");
    const target = await provision("phase4-all-target", "shop-main", true, "STAFF");
    const actorSignIn = await signIn(actor.email, actor.password);
    await signIn(target.email, target.password);
    await signIn(target.email, target.password);
    expect(await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-all-target"))).toHaveLength(2);

    const response = await adminSessionRevoke(new Request("http://localhost:3000/api/admin/users/phase4-all-target/sessions", {
      method: "DELETE",
      headers: { cookie: actorSignIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "all", reason: "Test all revoke" }),
    }), { params: Promise.resolve({ id: "phase4-all-target" }) });
    expect(response.status).toBe(200);
    expect(await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-all-target"))).toHaveLength(0);
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "phase4-all-target"));
    expect(audits.map((entry) => entry.action)).toContain("user.sessions_revoked");
  });

  it("rolls back session revocation when the audit insert fails", async () => {
    const actor = await provision("phase4-rollback-actor");
    const target = await provision("phase4-rollback-target", "shop-main", true, "STAFF");
    const actorSignIn = await signIn(actor.email, actor.password);
    await signIn(target.email, target.password);
    const beforeSessions = await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-rollback-target"));
    await database.run(sql.raw("CREATE TRIGGER fail_phase4_audit BEFORE INSERT ON audit_entries BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END"));

    await expect(adminSessionRevoke(new Request("http://localhost:3000/api/admin/users/phase4-rollback-target/sessions", {
      method: "DELETE",
      headers: { cookie: actorSignIn.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "all", reason: "rollback test" }),
    }), { params: Promise.resolve({ id: "phase4-rollback-target" }) })).resolves.toMatchObject({ status: 500 });

    const afterSessions = await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-rollback-target"));
    expect(afterSessions).toHaveLength(beforeSessions.length);
  });

  it("revokes only other Better Auth sessions and keeps the current session", async () => {
    const credentials = await provision("phase4-others");
    const first = await signIn(credentials.email, credentials.password);
    await signIn(credentials.email, credentials.password);
    expect(await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-others"))).toHaveLength(2);

    const response = await deleteSession(new Request("http://localhost:3000/api/auth/session", {
      method: "DELETE",
      headers: { cookie: first.cookie, origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ scope: "others" }),
    }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ scope: "others", affectedCount: 1 });
    const remaining = await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-others"));
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.token).toBeDefined();
  });

  describe("signing out one other device (#962)", () => {
    const remove = (cookie: string, body: unknown, origin: string | null = "http://localhost:3000") => deleteSession(new Request("http://localhost:3000/api/auth/session", {
      method: "DELETE",
      headers: { ...(cookie && { cookie }), ...(origin && { origin }), "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const sessionsOf = async (userId: string) => (await database.select().from(authSessions).where(eq(authSessions.userId, userId))).map(({ id }) => id);

    it("ends only that one, and the audit log says so", async () => {
      const credentials = await provision("one-device", "shop-main", true, "STAFF");
      await signIn(credentials.email, credentials.password);
      const [phone] = await sessionsOf("one-device");
      const computer = await signIn(credentials.email, credentials.password);
      await signIn(credentials.email, credentials.password);
      const before = await sessionsOf("one-device");

      const response = await remove(computer.cookie, { scope: "single", sessionId: phone });
      expect(response.status).toBe(200);
      expect((await response.json()).data).toEqual({ revoked: true, scope: "single", affectedCount: 1 });
      expect(response.headers.get("set-cookie")).toBeNull();
      expect((await sessionsOf("one-device")).sort()).toEqual(before.filter((id) => id !== phone).sort());
      const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "one-device"));
      expect(audits.map(({ action, actor, detailsJson }) => [action, actor, JSON.parse(detailsJson).sessionId])).toEqual([["user.session_revoked", "one-device", phone]]);
    });

    it("never touches another person's session, also for an admin, and does not say that it exists", async () => {
      const admin = await provision("device-admin");
      const other = await provision("device-other", "shop-main", true, "STAFF");
      const signedIn = await signIn(admin.email, admin.password);
      await signIn(other.email, other.password);
      const [theirs] = await sessionsOf("device-other");
      const answers = await Promise.all([theirs, "no-such-session"].map(async (sessionId) => {
        const response = await remove(signedIn.cookie, { scope: "single", sessionId });
        const { code, message } = await response.json();
        return { status: response.status, code, message };
      }));
      expect(answers[0]).toMatchObject({ status: 404, code: "NOT_FOUND" });
      expect(answers[1]).toEqual(answers[0]);
      expect(await sessionsOf("device-other")).toEqual([theirs]);
      expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "user.session_revoked"))).toHaveLength(0);
    });

    it("signs this device out when its own session is named", async () => {
      const credentials = await provision("own-device");
      const signedIn = await signIn(credentials.email, credentials.password);
      const [own] = await sessionsOf("own-device");
      const response = await remove(signedIn.cookie, { scope: "single", sessionId: own });
      expect((await response.json()).data).toEqual({ revoked: true, scope: "current" });
      expect(response.headers.get("set-cookie")).toContain("better-auth.session_token=;");
      expect(await sessionsOf("own-device")).toEqual([]);
    });

    it("refuses a missing session ID, another site and a signed-out person", async () => {
      const credentials = await provision("device-refused");
      const { cookie } = await signIn(credentials.email, credentials.password);
      const [own] = await sessionsOf("device-refused");
      const refusals = [
        await remove(cookie, { scope: "single" }), await remove(cookie, { scope: "single", sessionId: "" }), await remove(cookie, { scope: "all" }),
        await remove(cookie, { scope: "single", sessionId: own }, "https://evil.example"), await remove(cookie, { scope: "single", sessionId: own }, null),
        await remove("", { scope: "single", sessionId: own }),
      ];
      expect(refusals.map(({ status }) => status)).toEqual([422, 422, 422, 403, 403, 401]);
      expect(await sessionsOf("device-refused")).toEqual([own]);
    });
  });

  it("keeps concurrent touches monotonic and never revives a concurrently revoked session", async () => {
    const credentials = await provision("phase4-concurrency");
    const signedIn = await signIn(credentials.email, credentials.password);
    const session = (await database.select().from(authSessions).where(eq(authSessions.userId, "phase4-concurrency")))[0]!;
    const now = new Date(Date.now() + 2 * 60 * 1000);

    const touches = await Promise.all([
      touchBetterAuthSession(database, session.id, "phase4-concurrency", now),
      touchBetterAuthSession(database, session.id, "phase4-concurrency", now),
    ]);
    expect(touches.every((result) => result.valid)).toBe(true);
    expect((await database.select().from(authSessions).where(eq(authSessions.id, session.id)))[0]?.lastActivityAt?.getTime()).toBe(now.getTime());

    await Promise.all([
      touchBetterAuthSession(database, session.id, "phase4-concurrency", new Date(now.getTime() + 2 * 60 * 1000)),
      revokeSessionById(database, "phase4-concurrency", session.id),
    ]);
    expect(await database.select().from(authSessions).where(eq(authSessions.id, session.id))).toHaveLength(0);
    expect(signedIn.cookie).toContain("better-auth.session_token=");
  });

  it("enforces the proposed MANAGER hierarchy and foreign-shop isolation", async () => {
    const manager = await provision("phase4-manager", "shop-main", true, "MANAGER");
    await provision("phase4-peer-manager", "shop-main", true, "MANAGER");
    await provision("phase4-foreign-target", "shop-other", true, "STAFF");
    const managerSignIn = await signIn(manager.email, manager.password);

    const peer = await adminSessionList(new Request("http://localhost:3000/api/admin/users/phase4-peer-manager/sessions", { headers: { cookie: managerSignIn.cookie } }), {
      params: Promise.resolve({ id: "phase4-peer-manager" }),
    });
    expect(peer.status).toBe(403);

    const foreign = await adminSessionList(new Request("http://localhost:3000/api/admin/users/phase4-foreign-target/sessions", { headers: { cookie: managerSignIn.cookie } }), {
      params: Promise.resolve({ id: "phase4-foreign-target" }),
    });
    expect(foreign.status).toBe(404);
  });

  it("rejects an incorrect password without issuing a session", async () => {
    const credentials = await provision("wrong-password");
    const result = await signIn(credentials.email, "WrongPassword123!");
    expect(result.response.status).toBe(401);
    expect(result.cookie).toBe("");
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it.each([
    ["meets the password rule", "WrongPassword123!"],
    ["is empty", ""],
    ["is short", "abc"],
    ["has no special character", "WrongPassword123"],
  ])("gives a known and an unknown email the same answer when the wrong password %s (#1107)", async (_, password) => {
    const { email } = await provision("same-answer");
    const answers = await Promise.all([email, "nobody@example.test"].map(async (address) => {
      const { response, cookie } = await signIn(address, password);
      return { status: response.status, body: await response.text(), cookie };
    }));
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[0]).toMatchObject({ status: 401, cookie: "" });
    expect(JSON.parse(answers[0]!.body)).toEqual({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
  });

  it("still refuses to store a password that breaks the rule (#1107)", () => {
    for (const password of ["", "abc", "WrongPassword123"]) expect(() => hashPassword(password)).toThrow("at least 8 characters");
  });

  it("signs in, maps the session to the active configured-shop user, and signs out", async () => {
    const credentials = await provision("admin-main");
    const signedIn = await signIn(credentials.email, credentials.password);
    expect(signedIn.response.status).toBe(200);
    expect(signedIn.cookie).toContain("better-auth.session_token=");

    const request = new Request("http://localhost:3000/api/admin/orders", { headers: { cookie: signedIn.cookie } });
    await expect(currentUser(database, request)).resolves.toMatchObject({ id: "admin-main", shopId: "shop-main", active: true });

    const signedOut = await auth.handler(new Request("http://localhost:3000/api/auth/better/sign-out", { method: "POST", headers: { cookie: signedIn.cookie, origin: "http://localhost:3000" } }));
    expect(signedOut.status).toBe(200);
    await expect(currentUser(database, request)).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });

    // The sign-out button opens the sign-in page only after a yes, so a session that has ended must get one too (#1111).
    const again = await auth.handler(new Request("http://localhost:3000/api/auth/better/sign-out", { method: "POST", headers: { cookie: signedIn.cookie, origin: "http://localhost:3000" } }));
    expect(again.status).toBe(200);
  });

  it.each([
    ["inactive membership", "shop-main", false],
    ["cross-shop membership", "shop-other", true],
  ])("fails closed at session issuance for %s", async (_label, shopId, active) => {
    const credentials = await provision(`blocked-${sequence}`, shopId, active);
    const signedIn = await signIn(credentials.email, credentials.password);
    expect(signedIn.response.status).toBe(401);
    expect(signedIn.cookie).toBe("");
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it("fails closed when the Better Auth identity has no shop membership", async () => {
    const credentials = await provision("missing-membership");
    await database.delete(users).where(eq(users.id, "missing-membership"));
    const signedIn = await signIn(credentials.email, credentials.password);
    expect(signedIn.response.status).toBe(401);
    expect(signedIn.cookie).toBe("");
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it("fails closed when the mapped user has no Better Auth credential account", async () => {
    const credentials = await provision("missing-credential");
    const signedIn = await signIn(credentials.email, credentials.password);
    await database.delete(authAccounts).where(eq(authAccounts.userId, "missing-credential"));
    await expect(currentUser(database, new Request("http://localhost:3000/admin", { headers: { cookie: signedIn.cookie } }))).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("rejects a tampered Better Auth cookie", async () => {
    await expect(currentUser(database, new Request("http://localhost:3000/admin", {
      headers: { cookie: "better-auth.session_token=tampered" },
    }))).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
  });

  it("proves a supported session.create database hook can block session issuance", async () => {
    const credentials = await provision("temporary-expired");
    const policyHook = vi.fn(async (userId: string) => userId !== "temporary-expired");
    const guarded = createBetterAuthInstance({ database, policyHooks: { beforeSessionCreate: policyHook } });
    const result = await signIn(credentials.email, credentials.password, guarded);

    expect(result.response.ok).toBe(false);
    expect(result.cookie).toBe("");
    expect(policyHook).toHaveBeenCalledWith("temporary-expired");
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it("tells a suspended person why they cannot sign in, but only after the right password", async () => {
    const suspended = await provision("suspended-member", "shop-main", false, "STAFF");
    const foreign = await provision("suspended-foreign", "shop-other", false, "STAFF");
    const attempt = async (email: string, password: string) => {
      const { response, cookie } = await signIn(email, password);
      return { status: response.status, cookie, body: await response.json() };
    };

    expect(await attempt(suspended.email, suspended.password)).toEqual({
      status: 401, cookie: "", body: { code: "ACCOUNT_SUSPENDED", message: "Your account is suspended. Ask an admin to activate it." },
    });
    // Nobody can test who works here, or who is suspended.
    const unknown = await attempt("nobody@example.test", "WrongPassword123!");
    expect(await attempt(suspended.email, "WrongPassword123!")).toEqual(unknown);
    expect(unknown.body.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect((await attempt(foreign.email, foreign.password)).body.code).toBe("FAILED_TO_CREATE_SESSION");
    expect(await database.select().from(authSessions)).toHaveLength(0);

    await database.update(users).set({ active: true }).where(eq(users.id, "suspended-member"));
    expect((await attempt(suspended.email, suspended.password)).status).toBe(200);
  });

  it("blocks session issuance when temporary credential has expired using injected now provider", async () => {
    const credentials = await provision("temp-expired-user");
    const issued = "2026-09-12T12:00:00.000Z";
    const expires = "2026-09-13T12:00:00.000Z";
    await database
      .update(users)
      .set({
        mustChangePassword: true,
        temporaryPasswordIssuedAt: issued,
        temporaryPasswordExpiresAt: expires,
      })
      .where(eq(users.id, "temp-expired-user"));

    // At or after expiry: session creation must be rejected
    const expiredAuth = createBetterAuthInstance({
      database,
      now: () => new Date("2026-09-13T12:00:00.000Z"),
    });
    const resultExpired = await signIn(credentials.email, credentials.password, expiredAuth);
    expect(resultExpired.response.status).toBe(401);
    expect(resultExpired.cookie).toBe("");
    expect(await resultExpired.response.json()).toEqual({ code: "TEMPORARY_PASSWORD_EXPIRED", message: "Your first password is too old. Ask an admin for a new one." });
    // Only the right password says so; with a wrong one nobody can test who works here (#962).
    const wrong = await signIn(credentials.email, "WrongPassword123!", expiredAuth);
    const unknown = await signIn("nobody@example.test", "WrongPassword123!", expiredAuth);
    expect(wrong.response.status).toBe(unknown.response.status);
    const wrongBody = await wrong.response.json();
    expect(wrongBody).toEqual(await unknown.response.json());
    expect(wrongBody.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(await database.select().from(authSessions)).toHaveLength(0);

    // Before expiry: restricted session creation must succeed
    const activeAuth = createBetterAuthInstance({
      database,
      now: () => new Date("2026-09-12T18:00:00.000Z"),
    });
    const resultActive = await signIn(credentials.email, credentials.password, activeAuth);
    expect(resultActive.response.status).toBe(200);
    expect(resultActive.cookie).toContain("better-auth.session_token=");
    expect(await database.select().from(authSessions)).toHaveLength(1);
  });

  it("rejects Better Auth sign-in on preview deployments", async () => {
    process.env.VERCEL_ENV = "preview";
    try {
      const { POST } = await import("@/app/api/auth/better/[...all]/route");
      const response = await POST(new Request("https://preview.example.vercel.app/api/auth/better/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://preview.example.vercel.app" },
        body: JSON.stringify({ email: "admin@example.test", password: "Password123!" }),
      }));
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        code: "PREVIEW_AUTH_DISABLED",
        correlationId: expect.any(String),
      });
    } finally {
      delete process.env.VERCEL_ENV;
    }
  });

  it("keeps an Admin email immutable at the API boundary", async () => {
    const credentials = await provision("immutable-email");
    const signedIn = await signIn(credentials.email, credentials.password);
    const { PATCH } = await import("@/app/api/admin/users/[id]/route");
    const response = await PATCH(new Request("http://localhost:3000/api/admin/users/immutable-email", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: signedIn.cookie },
      body: JSON.stringify({ action: "update", email: "changed@example.test" }),
    }), { params: Promise.resolve({ id: "immutable-email" }) });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(await database.query.users.findFirst({ where: eq(users.id, "immutable-email") })).toMatchObject({ email: credentials.email });
  });

  it("pages every matching user once and clamps pages after filtering", async () => {
    const credentials = await provision("roster-admin");
    const signedIn = await signIn(credentials.email, credentials.password);
    const ids = Array.from({ length: 45 }, (_, index) => `member-${String(index + 1).padStart(2, "0")}`);
    await database.insert(users).values([
      ...ids.map((id) => ({ id, shopId: "shop-main", username: id, displayName: `Member ${id.slice(-2)}`, role: "STAFF" as const, createdAt: new Date().toISOString() })),
      { id: "foreign-member", shopId: "shop-other", username: "foreign-member", displayName: "Member 00", role: "STAFF", createdAt: new Date().toISOString() },
    ]);
    const { GET } = await import("@/app/api/admin/users/route");
    const read = async (query: string) => {
      const response = await GET(new Request(`http://localhost:3000/api/admin/users?${query}`, { headers: { cookie: signedIn.cookie } }));
      expect(response.status).toBe(200);
      return (await response.json()).data;
    };
    const pages = [];
    for (const page of [1, 2, 3]) {
      const result = await read(`q=Member&role=STAFF&page=${page}&pageSize=20`);
      expect(result).toMatchObject({ total: 45, page, pageSize: 20, totalPages: 3, hasNextPage: page < 3 });
      expect(result.items).toHaveLength(page === 3 ? 5 : 20);
      pages.push(...result.items.map((item: { id: string }) => item.id));
    }
    expect(pages).toEqual(ids);
    const clamped = await read("q=Member&role=STAFF&page=99&pageSize=20");
    expect(clamped).toMatchObject({ page: 3, total: 45 });
    expect(clamped.items.map((item: { id: string }) => item.id)).toEqual(ids.slice(40));
    expect(await read("q=Member%2045&page=3&pageSize=20")).toMatchObject({ page: 1, total: 1, items: [{ id: "member-45" }] });
    expect(await read("q=NoMatch&page=3&pageSize=20")).toMatchObject({ page: 1, total: 0, items: [] });
  });

  it("rejects invalid trimmed names through the profile API and saves padded valid names consistently", async () => {
    const credentials = await provision("profile-name-admin");
    const signedIn = await signIn(credentials.email, credentials.password);
    await provision("profile-name-staff", "shop-main", true, "STAFF");
    const { PATCH } = await import("@/app/api/admin/users/[id]/route");
    const updateName = (displayName: string, cookie = signedIn.cookie) => PATCH(new Request("http://localhost:3000/api/admin/users/profile-name-staff", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action: "update", displayName }),
    }), { params: Promise.resolve({ id: "profile-name-staff" }) });

    for (const name of ["  ", " A ", "X".repeat(121)]) {
      const response = await updateName(name);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    }
    expect(await database.query.users.findFirst({ where: eq(users.id, "profile-name-staff") })).toMatchObject({ displayName: "profile-name-staff" });
    expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, "profile-name-staff") })).toMatchObject({ name: "profile-name-staff" });
    expect(await database.select().from(auditEntries)).toHaveLength(0);
    expect((await updateName("Valid Name", "")).status).toBe(401);

    for (const name of ["Li", "X".repeat(120)]) {
      expect((await updateName(`  ${name}  `)).status).toBe(200);
      expect(await database.query.users.findFirst({ where: eq(users.id, "profile-name-staff") })).toMatchObject({ displayName: name });
      expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, "profile-name-staff") })).toMatchObject({ name });
    }

    await database.run(sql`CREATE TRIGGER reject_profile_name_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'user.profile_updated' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
    expect((await updateName("Failed Update")).status).toBe(500);
    expect(await database.query.users.findFirst({ where: eq(users.id, "profile-name-staff") })).toMatchObject({ displayName: "X".repeat(120) });
    expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, "profile-name-staff") })).toMatchObject({ name: "X".repeat(120) });
  });

  it("enforces the same effective permissions shown for managers and administrators", async () => {
    const admin = await provision("policy-admin");
    const otherAdmin = await provision("policy-other-admin");
    const manager = await provision("policy-manager", "shop-main", true, "MANAGER");
    const adminSession = await signIn(admin.email, admin.password);
    const otherAdminSession = await signIn(otherAdmin.email, otherAdmin.password);
    const managerSession = await signIn(manager.email, manager.password);
    const { GET: list } = await import("@/app/api/admin/users/route");
    const { GET: detail, PATCH } = await import("@/app/api/admin/users/[id]/route");
    const { GET: exportAudit } = await import("@/app/api/admin/audit/export/route");
    const actor = { id: "policy-manager", shopId: "shop-main", role: "MANAGER" as const };
    expect(await hasUserPermission(database, actor, "orders.delete")).toBe(false);
    expect(await hasUserPermission(database, actor, "audit.export")).toBe(false);
    expect((await exportAudit(new Request("http://localhost:3000/api/admin/audit/export", { headers: { cookie: managerSession.cookie } }))).status).toBe(403);

    await database.insert(userPermissions).values([
      { id: "manager-extra", shopId: "shop-main", userId: actor.id, permission: "orders.delete", granted: true, updatedAt: new Date().toISOString() },
      { id: "manager-revoke", shopId: "shop-main", userId: actor.id, permission: "orders.read", granted: false, updatedAt: new Date().toISOString() },
      { id: "manager-alias", shopId: "shop-main", userId: actor.id, permission: "catalog.product.delete_unreferenced", granted: true, updatedAt: new Date().toISOString() },
      { id: "manager-canonical-deny", shopId: "shop-main", userId: actor.id, permission: "catalog.product.delete", granted: false, updatedAt: new Date().toISOString() },
      { id: "admin-ignored-revoke", shopId: "shop-main", userId: "policy-admin", permission: "orders.read", granted: false, updatedAt: new Date().toISOString() },
    ]);
    expect(await hasUserPermission(database, actor, "orders.delete")).toBe(true);
    expect(await hasUserPermission(database, actor, "orders.read")).toBe(false);
    expect(await hasUserPermission(database, actor, "catalog.product.delete")).toBe(false);
    const { GET: orders } = await import("@/app/api/admin/orders/route");
    expect((await orders(new Request("http://localhost:3000/api/admin/orders", { headers: { cookie: managerSession.cookie } }))).status).toBe(403);

    const roster = await (await list(new Request("http://localhost:3000/api/admin/users", { headers: { cookie: adminSession.cookie } }))).json();
    for (const id of ["policy-admin", "policy-manager"]) {
      const response = await detail(new Request(`http://localhost:3000/api/admin/users/${id}`, { headers: { cookie: adminSession.cookie } }), { params: Promise.resolve({ id }) });
      const data = (await response.json()).data;
      expect(data.permissions).toEqual(roster.data.items.find((row: { id: string }) => row.id === id).permissions);
      expect(data.permissions.includes("orders.read")).toBe(id === "policy-admin");
      expect(data.permissions).toContain("orders.delete");
      expect(data.customOverrides.revoked.toSorted()).toEqual(id === "policy-admin" ? [] : ["catalog.product.delete", "orders.read"]);
    }
    const { PUT } = await import("@/app/api/admin/users/[id]/permissions/route");
    expect((await PUT(new Request("http://localhost:3000/api/admin/users/policy-admin/permissions", {
      method: "PUT", headers: { "content-type": "application/json", cookie: otherAdminSession.cookie }, body: JSON.stringify({ permission: "orders.read", granted: false }),
    }), { params: Promise.resolve({ id: "policy-admin" }) })).status).toBe(403);
    expect((await PATCH(new Request("http://localhost:3000/api/admin/users/policy-admin", {
      method: "PATCH", headers: { "content-type": "application/json", cookie: otherAdminSession.cookie }, body: JSON.stringify({ action: "reset_permissions" }),
    }), { params: Promise.resolve({ id: "policy-admin" }) })).status).toBe(403);
  });

  it.each(["STAFF", "MANAGER"] as const)("limits %s user management to assigning non-privileged roles", async (actorRole) => {
    const delegate = await provision("role-delegate", "shop-main", true, actorRole);
    await provision("role-target", "shop-main", true, "STAFF");
    await database.insert(userPermissions).values({ id: "delegate-manage", shopId: "shop-main", userId: "role-delegate", permission: "shop_users.manage", granted: true, updatedAt: new Date().toISOString() });
    const signedIn = await signIn(delegate.email, delegate.password);
    const { POST } = await import("@/app/api/admin/users/route");
    const { PATCH } = await import("@/app/api/admin/users/[id]/route");
    const create = (role: string) => POST(new Request("http://localhost:3000/api/admin/users", {
      method: "POST", headers: { "content-type": "application/json", cookie: signedIn.cookie },
      body: JSON.stringify({ email: `${role.toLowerCase()}-created@example.test`, displayName: "Created Member", role }),
    }));
    const update = (action: string, role: string) => PATCH(new Request("http://localhost:3000/api/admin/users/role-target", {
      method: "PATCH", headers: { "content-type": "application/json", cookie: signedIn.cookie },
      body: JSON.stringify({ action, role }),
    }), { params: Promise.resolve({ id: "role-target" }) });

    for (const role of ["ADMIN", "MANAGER"]) {
      for (const response of [await create(role), await update("role", role), await update("update", role)]) {
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: "FORBIDDEN", correlationId: expect.any(String) });
      }
    }
    expect(await database.query.users.findFirst({ where: eq(users.id, "role-target") })).toMatchObject({ role: "STAFF" });
    expect(await database.select().from(users)).toHaveLength(2);
    expect(await database.select().from(authUsers)).toHaveLength(2);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
    for (const role of ["STAFF", "CONTENT_CREATOR"]) expect((await create(role)).status).toBe(201);
    expect((await update("role", "CONTENT_CREATOR")).status).toBe(200);
  });

  it.each(["role", "update"])("requires fresh ADMIN review of ambiguous legacy overrides through %s", async (action) => {
    const admin = await provision("review-admin");
    const delegate = await provision("review-delegate", "shop-main", true, "MANAGER");
    const target = await provision("review-target", "shop-main", true, "STAFF");
    const adminSession = await signIn(admin.email, admin.password);
    const delegateSession = await signIn(delegate.email, delegate.password);
    const targetSession = await signIn(target.email, target.password);
    const row = { id: "uncertain", userId: "review-target", shopId: "shop-main", permission: "reviews.feature", granted: true, updatedAt: "2026-01-01T00:00:00.000Z" };
    await database.insert(userPermissions).values(row);
    await database.insert(auditEntries).values({ id: "foreign-evidence", shopId: "shop-other", actor: "admin", action: "user.created", entityType: "user", entityId: row.userId, detailsJson: JSON.stringify({ role: "MANAGER" }), createdAt: row.updatedAt });
    const { PATCH } = await import("@/app/api/admin/users/[id]/route");
    const update = (cookie: string, permissionReview?: unknown, id = row.userId) => PATCH(new Request(`http://localhost:3000/api/admin/users/${id}`, {
      method: "PATCH", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action, role: "CONTENT_CREATOR", permissionReview }),
    }), { params: Promise.resolve({ id }) });
    expect((await update("", undefined)).status).toBe(401);
    expect((await update(adminSession.cookie, { rows: [] })).status).toBe(422);
    const required = await update(adminSession.cookie);
    expect(required.status).toBe(409);
    const body = await required.json();
    expect(body).toMatchObject({ code: "PERMISSION_REVIEW_REQUIRED", correlationId: expect.any(String), detail: { fromRole: "STAFF", rows: [{ id: row.id, permission: row.permission }] } });
    expect((await update(delegateSession.cookie, body.detail)).status).toBe(409);
    expect(await database.query.users.findFirst({ where: eq(users.id, row.userId) })).toMatchObject({ role: "STAFF" });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.shopId, "shop-main"))).toHaveLength(0);
    await expect(currentUser(database, new Request("http://localhost/admin", { headers: { cookie: targetSession.cookie } }))).resolves.toMatchObject({ id: row.userId });

    await database.update(userPermissions).set({ updatedAt: "2026-02-01T00:00:00.000Z" }).where(eq(userPermissions.id, row.id));
    const stale = await update(adminSession.cookie, body.detail);
    expect(stale.status).toBe(409);
    const fresh = (await stale.json()).detail;
    expect(fresh.rows[0].updatedAt).toBe("2026-02-01T00:00:00.000Z");
    expect((await update(adminSession.cookie, fresh)).status).toBe(200);
    expect(await database.query.users.findFirst({ where: eq(users.id, row.userId) })).toMatchObject({ role: "CONTENT_CREATOR" });
    await expect(currentUser(database, new Request("http://localhost/admin", { headers: { cookie: targetSession.cookie } }))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const again = await signIn(target.email, target.password);
    const actor = await currentUser(database, new Request("http://localhost/admin", { headers: { cookie: again.cookie } }));
    expect(await hasUserPermission(database, actor, "reviews.feature")).toBe(true);
    const next = await PATCH(new Request("http://localhost/api/admin/users/review-target", {
      method: "PATCH", headers: { "content-type": "application/json", cookie: adminSession.cookie }, body: JSON.stringify({ action, role: "STAFF" }),
    }), { params: Promise.resolve({ id: row.userId }) });
    expect(next.status).toBe(200);
    expect(await hasUserPermission(database, { ...actor, role: "STAFF" }, "reviews.feature")).toBe(true);
  });

  it("adds nobody when signed out, without shop_users.manage or with wrong input (#958)", async () => {
    const admin = await provision("add-refused-admin");
    const reader = await provision("add-refused-reader", "shop-main", true, "STAFF");
    // Seeing the users is not enough to add one.
    await database.insert(userPermissions).values({ id: "reader-read", shopId: "shop-main", userId: "add-refused-reader", permission: "shop_users.read", granted: true, updatedAt: new Date().toISOString() });
    const adminSession = await signIn(admin.email, admin.password);
    const readerSession = await signIn(reader.email, reader.password);
    const { POST } = await import("@/app/api/admin/users/route");
    const valid = { email: "refused@example.test", displayName: "Refused Member", role: "STAFF" };
    const refusal = async (cookie: string, body: unknown) => {
      const response = await POST(new Request("http://localhost:3000/api/admin/users", {
        method: "POST", headers: { "content-type": "application/json", cookie }, body: typeof body === "string" ? body : JSON.stringify(body),
      }));
      return { status: response.status, body: await response.json() };
    };
    const refused = (status: number, code: string) => ({ status, body: { code, correlationId: expect.any(String) } });

    expect(await refusal("", valid)).toMatchObject(refused(401, "UNAUTHORIZED"));
    expect(await refusal(readerSession.cookie, valid)).toMatchObject(refused(403, "FORBIDDEN"));
    for (const wrong of ["{", {}, { ...valid, email: "not-an-email" }, { ...valid, displayName: " A " }, { ...valid, displayName: "A".repeat(121) }, { ...valid, role: "OWNER" }]) {
      expect(await refusal(adminSession.cookie, wrong), JSON.stringify(wrong)).toMatchObject(refused(422, "VALIDATION_ERROR"));
    }
    expect(await database.select().from(users)).toHaveLength(2);
    expect(await database.select().from(authUsers)).toHaveLength(2);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("makes the first password on the server and ignores one that is sent (#965)", async () => {
    const admin = await provision("first-password-admin");
    const { cookie } = await signIn(admin.email, admin.password);
    const { POST } = await import("@/app/api/admin/users/route");
    const logged = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    const before = Date.now();
    const response = await POST(new Request("http://localhost:3000/api/admin/users", {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ email: "first-password@example.test", displayName: "New Member", role: "STAFF", password: "ChosenByCaller1!" }),
    }));
    const output = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
    logged.forEach((spy) => spy.mockRestore());

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { data } = await response.json();
    expect(data).toEqual({ user: expect.objectContaining({ email: "first-password@example.test", role: "STAFF", mustChangePassword: true }), temporaryPassword: expect.stringMatching(PASSWORD_RULE), temporaryPasswordExpiresAt: data.user.temporaryPasswordExpiresAt });
    expect(data.temporaryPassword).toHaveLength(16);
    expect(Date.parse(data.temporaryPasswordExpiresAt) - before).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
    expect(output).not.toContain(data.temporaryPassword);
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, data.user.id));
    expect(audits.map(({ action, detailsJson }) => [action, JSON.parse(detailsJson)])).toEqual([["user.created", { role: "STAFF", expiresAt: data.temporaryPasswordExpiresAt }]]);

    expect((await signIn(data.user.email, "ChosenByCaller1!")).response.status).toBe(401);
    const first = await signIn(data.user.email, data.temporaryPassword);
    expect(first.response.status).toBe(200);
    const { GET: listOrders } = await import("@/app/api/admin/orders/route");
    const blocked = await listOrders(new Request("http://localhost:3000/api/admin/orders", { headers: { cookie: first.cookie } }));
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).detail).toMatchObject({ reason: "PASSWORD_CHANGE_REQUIRED" });
  });

  it("creates a manager then demotes and reauthenticates without inherited privileges", async () => {
    const adminCredentials = await provision("profile-role-admin");
    const adminSession = await signIn(adminCredentials.email, adminCredentials.password);
    const { POST } = await import("@/app/api/admin/users/route");
    const created = await POST(new Request("http://localhost:3000/api/admin/users", {
      method: "POST", headers: { "content-type": "application/json", cookie: adminSession.cookie },
      body: JSON.stringify({ email: "demoted-manager@example.test", displayName: "Manager User", role: "MANAGER" }),
    }));
    expect(created.status).toBe(201);
    const { user: manager, temporaryPassword } = (await created.json()).data;
    const temporarySession = await signIn(manager.email, temporaryPassword);
    expect((await changePassword(new Request("http://localhost:3000/api/auth/change-password", {
      method: "POST", headers: { "content-type": "application/json", cookie: temporarySession.cookie },
      body: JSON.stringify({ currentPassword: temporaryPassword, newPassword: "PermanentPassword123!" }),
    }))).status).toBe(200);
    const managerSession = await signIn(manager.email, "PermanentPassword123!");
    const { PATCH } = await import("@/app/api/admin/users/[id]/route");

    const response = await PATCH(new Request(`http://localhost:3000/api/admin/users/${manager.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: adminSession.cookie },
      body: JSON.stringify({ action: "update", displayName: "Staff User", role: "STAFF" }),
    }), { params: Promise.resolve({ id: manager.id }) });

    expect(response.status).toBe(200);
    expect(await database.query.users.findFirst({ where: eq(users.id, manager.id) })).toMatchObject({ role: "STAFF", displayName: "Staff User" });
    await expect(currentUser(database, new Request("http://localhost:3000/manager", { headers: { cookie: managerSession.cookie } }))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await database.select().from(authSessions).where(eq(authSessions.userId, manager.id))).toHaveLength(0);
    const signedInAgain = await signIn(manager.email, "PermanentPassword123!");
    const actor = await currentUser(database, new Request("http://localhost/admin", { headers: { cookie: signedInAgain.cookie } }));
    expect(await hasUserPermission(database, actor, "shop_users.manage")).toBe(false);
    const { GET } = await import("@/app/api/admin/users/route");
    expect((await GET(new Request("http://localhost/api/admin/users", { headers: { cookie: signedInAgain.cookie } }))).status).toBe(403);
  });

  it("provisions the application and Better Auth identities atomically", async () => {
    const credentials = await provision("provisioning-admin");
    const admin = (await signIn(credentials.email, credentials.password)).cookie;
    const { user: created } = await createUser(database, new Request("http://localhost/manager", { headers: { cookie: admin } }), { email: "provisioned@example.test", displayName: "Provisioned", role: "STAFF" });
    expect(created.email).toBe("provisioned@example.test");
    expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, created.id) })).toMatchObject({ email: created.email, emailVerified: false });
    expect(await database.query.authAccounts.findFirst({ where: eq(authAccounts.userId, created.id) })).toMatchObject({ providerId: "credential", password: expect.any(String) });
  });

  it("rolls back user provisioning when the Better Auth identity conflicts", async () => {
    const credentials = await provision("rollback-admin");
    const admin = (await signIn(credentials.email, credentials.password)).cookie;
    const now = new Date();
    await database.insert(authUsers).values({ id: "existing-auth-user", name: "Existing", email: "conflict@example.test", emailVerified: false, createdAt: now, updatedAt: now });
    await expect(createUser(database, new Request("http://localhost/manager", { headers: { cookie: admin } }), { email: "conflict@example.test", displayName: "Conflict", role: "STAFF" })).rejects.toThrow();
    expect(await database.query.users.findFirst({ where: eq(users.email, "conflict@example.test") })).toBeUndefined();
  });

  it("fails closed without issuing session when database query throws in beforeSessionCreate hook", async () => {
    const credentials = await provision("hook-fail-user");
    // Mock database query failure specifically in hook user lookup while preserving drizzle adapter methods
    const faultyDb = Object.create(database);
    faultyDb.query = {
      ...database.query,
      users: {
        ...database.query.users,
        findFirst: vi.fn(async () => {
          throw new Error("Simulated database query outage");
        }),
      },
    };

    const faultyAuth = createBetterAuthInstance({ database: faultyDb });
    const result = await signIn(credentials.email, credentials.password, faultyAuth);
    expect(result.response.status).toBe(401);
    expect(result.cookie).toBe("");
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it("preserves active Better Auth session when reconcileBootstrapAdmin is rerun", async () => {
    const bootstrapInput = {
      id: "bootstrap-admin-session-test",
      shopId: "shop-main",
      email: "bootstrap-active@example.test",
      displayName: "Bootstrap Admin",
      hashedPassword: hashPassword("Password123!"),
      now: new Date("2026-09-12T12:00:00.000Z"),
    };

    // Initial seed
    await reconcileBootstrapAdmin(database, bootstrapInput);

    // Sign in to establish an active Better Auth session
    const signedIn = await signIn(bootstrapInput.email, "Password123!");
    expect(signedIn.response.status).toBe(200);
    expect(signedIn.cookie).toContain("better-auth.session_token=");
    expect(await database.select().from(authSessions)).toHaveLength(1);

    const request = new Request("http://localhost:3000/api/admin/orders", {
      headers: { cookie: signedIn.cookie },
    });
    await expect(currentUser(database, request)).resolves.toMatchObject({
      id: bootstrapInput.id,
      shopId: "shop-main",
      active: true,
    });

    // Rerun reconcileBootstrapAdmin (e.g. during redeploy or seed command)
    await reconcileBootstrapAdmin(database, {
      ...bootstrapInput,
      displayName: "Bootstrap Admin (Updated Profile)",
    });

    // Verify session remains intact and active in database
    expect(await database.select().from(authSessions)).toHaveLength(1);
    // Verify currentUser request still resolves successfully with existing session cookie
    await expect(currentUser(database, request)).resolves.toMatchObject({
      id: bootstrapInput.id,
      displayName: "Bootstrap Admin (Updated Profile)",
      active: true,
    });
  });

  it("completes full password change lifecycle: revokes Better Auth sessions, clears cookie, rejects old password, and authenticates with new password", async () => {
    const credentials = await provision("temp-lifecycle-user");
    const issued = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await database
      .update(users)
      .set({
        mustChangePassword: true,
        temporaryPasswordIssuedAt: issued,
        temporaryPasswordExpiresAt: expires,
      })
      .where(eq(users.id, "temp-lifecycle-user"));

    // 1. Sign in with temporary credential -> succeeds with restricted session
    const signedIn = await signIn(credentials.email, credentials.password);
    expect(signedIn.response.status).toBe(200);
    expect(signedIn.cookie).toContain("better-auth.session_token=");
    expect(await database.select().from(authSessions)).toHaveLength(1);

    // 2. Perform password change using current session cookie
    const changeReq = new Request("http://localhost:3000/api/auth/change-password", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: signedIn.cookie,
      },
      body: JSON.stringify({
        currentPassword: credentials.password,
        newPassword: "BrandNewSecurePassword123!",
      }),
    });

    const changeRes = await changePassword(changeReq);
    expect(changeRes.status).toBe(200);
    const body = await changeRes.json();
    expect(body).toMatchObject({ data: { changed: true, requireSignIn: true } });

    // Verify Set-Cookie clears session cookie (max-age=0)
    const setCookie = changeRes.headers.get("set-cookie");
    expect(setCookie).toBeDefined();
    expect(setCookie).toMatch(/(Max-Age=0|Expires=)/i);

    // 3. Verify in database: mustChangePassword cleared and temporary timestamps null
    const updatedUser = await database.query.users.findFirst({
      where: eq(users.id, "temp-lifecycle-user"),
    });
    expect(updatedUser?.mustChangePassword).toBe(false);
    expect(updatedUser?.temporaryPasswordIssuedAt).toBeNull();
    expect(updatedUser?.temporaryPasswordExpiresAt).toBeNull();

    // Verify audit entries captured both password change and session revocation
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "temp-lifecycle-user"));
    expect(audits.map((a) => a.action)).toContain("user.password_changed");
    expect(audits.map((a) => a.action)).toContain("user.sessions_revoked");

    // 4. Verify Better Auth sessions revoked in database
    expect(await database.select().from(authSessions)).toHaveLength(0);

    // 5. Subsequent request with old session cookie is rejected (UNAUTHORIZED)
    const subsequentReq = new Request("http://localhost:3000/api/admin/orders", {
      headers: { cookie: signedIn.cookie },
    });
    await expect(currentUser(database, subsequentReq)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });

    // 6. Signing in with old password fails (401)
    const oldSignIn = await signIn(credentials.email, credentials.password);
    expect(oldSignIn.response.status).toBe(401);
    expect(oldSignIn.cookie).toBe("");
    expect(await database.select().from(authSessions)).toHaveLength(0);

    // 7. Signing in with new password succeeds (200) and issues active session
    const newSignIn = await signIn(credentials.email, "BrandNewSecurePassword123!");
    expect(newSignIn.response.status).toBe(200);
    expect(newSignIn.cookie).toContain("better-auth.session_token=");
    expect(await database.select().from(authSessions)).toHaveLength(1);

    // Operational request with new cookie succeeds
    const newReq = new Request("http://localhost:3000/api/admin/orders", {
      headers: { cookie: newSignIn.cookie },
    });
    await expect(currentUser(database, newReq)).resolves.toMatchObject({
      id: "temp-lifecycle-user",
      mustChangePassword: false,
      active: true,
    });
  });

  it("refuses the current password as the new one, so the first change cannot keep a first password", async () => {
    const { email, password } = await provision("same-password");
    await database.update(users).set({ mustChangePassword: true, temporaryPasswordIssuedAt: new Date().toISOString(), temporaryPasswordExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() }).where(eq(users.id, "same-password"));
    const { cookie } = await signIn(email, password);
    const change = (currentPassword: string) => changePassword(new Request("http://localhost:3000/api/auth/change-password", {
      method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ currentPassword, newPassword: password }),
    }));
    const same = await change(password);
    expect(same.status).toBe(422);
    expect(await same.json()).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { newPassword: expect.any(String) } });
    const wrong = await change(`${password}x`);
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).fieldErrors).toEqual({ currentPassword: expect.any(String) });
    expect((await database.query.users.findFirst({ where: eq(users.id, "same-password") }))?.mustChangePassword).toBe(true);
    expect(await database.select().from(authSessions)).toHaveLength(1);
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, "same-password"))).map(({ action }) => action)).not.toContain("user.password_changed");
  });

  it("tells a wrong current password apart from an ended session, and changes nothing (#962)", async () => {
    const { email, password } = await provision("wrong-current");
    const { cookie } = await signIn(email, password);
    const change = (headers: Record<string, string>) => changePassword(new Request("http://localhost:3000/api/auth/change-password", {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ currentPassword: `${password}x`, newPassword: "BrandNewSecure123!" }),
    }));
    const wrong = await change({ cookie });
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).fieldErrors).toHaveProperty("currentPassword");
    const signedOut = await change({});
    expect(signedOut.status).toBe(401);
    expect((await signedOut.json()).fieldErrors).toBeUndefined();
    expect(await database.select().from(authSessions)).toHaveLength(1);
    expect((await signIn(email, password)).response.status).toBe(200);
  });

  it("allows only the approved Better Auth endpoints and blocks account/session mutations", async () => {
    const blockedPaths = [
      "http://localhost:3000/api/auth/better/change-password",
      "http://localhost:3000/api/auth/better/set-password",
      "http://localhost:3000/api/auth/better/reset-password",
      "http://localhost:3000/api/auth/better/reset-password/example-token",
      "http://localhost:3000/api/auth/better/request-password-reset",
      "http://localhost:3000/api/auth/better/update-user",
      "http://localhost:3000/api/auth/better/change-email",
      "http://localhost:3000/api/auth/better/delete-user",
      "http://localhost:3000/api/auth/better/revoke-session",
      "http://localhost:3000/api/auth/better/revoke-sessions",
      "http://localhost:3000/api/auth/better/revoke-other-sessions",
    ];

    for (const url of blockedPaths) {
      const postRes = await betterAuthPost(
        new Request(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ currentPassword: "Old", newPassword: "New" }),
        })
      );
      expect(postRes.status).toBe(404);
      const postBody = await postRes.json();
      expect(postBody).toMatchObject({
        code: "ENDPOINT_DISABLED",
        message: expect.stringContaining("canonical"),
        correlationId: expect.any(String),
      });

      const getRes = await betterAuthGet(new Request(url, { method: "GET" }));
      expect(getRes.status).toBe(404);
      const getBody = await getRes.json();
      expect(getBody).toMatchObject({
        code: "ENDPOINT_DISABLED",
        correlationId: expect.any(String),
      });
    }
  });

  it("emits user.temporary_password_expired audit event when expired temporary credential attempts session creation", async () => {
    const credentials = await provision("expired-temp-user", "shop-main", true);
    const issued = "2026-09-10T12:00:00.000Z";
    const expires = "2026-09-11T12:00:00.000Z"; // expired yesterday

    await database
      .update(users)
      .set({
        mustChangePassword: true,
        temporaryPasswordIssuedAt: issued,
        temporaryPasswordExpiresAt: expires,
      })
      .where(eq(users.id, "expired-temp-user"));

    // Attempt sign-in with expired temporary credential
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/better/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: credentials.email, password: credentials.password }),
      })
    );

    // Better Auth rejects session creation (401 / no session token)
    expect(response.status).toBe(401);
    expect(await database.select().from(authSessions)).toHaveLength(0);

    // Verify user.temporary_password_expired audit entry was created
    const audits = await database
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.entityId, "expired-temp-user"));
    expect(audits.map((a) => a.action)).toContain("user.temporary_password_expired");
    const expiryAudit = audits.find((a) => a.action === "user.temporary_password_expired");
    expect(expiryAudit?.detailsJson).toContain(expires);

    // Repeated attempts for the same issuance must not create audit noise.
    const secondResponse = await auth.handler(
      new Request("http://localhost:3000/api/auth/better/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: credentials.email, password: credentials.password }),
      })
    );
    expect(secondResponse.status).toBe(401);
    const repeatedAudits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "expired-temp-user"));
    expect(repeatedAudits.filter((entry) => entry.action === "user.temporary_password_expired")).toHaveLength(1);

  });
});
