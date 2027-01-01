import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as LINK } from "@/app/api/admin/pickers/[id]/link/route";
import { DELETE, GET as GET_ONE, PATCH } from "@/app/api/admin/pickers/[id]/route";
import { GET as GET_OLD } from "@/app/api/admin/pickers/old/route";
import { GET as LIST } from "@/app/api/admin/pickers/route";
import { GET as NOTIFICATIONS, POST as MARK } from "@/app/api/admin/notifications/route";
import { POST as MARK_READ } from "@/app/api/admin/notifications/[id]/read/route";
import { GET as SUMMARY } from "@/app/api/admin/navigation-summary/route";
import { PUT as SAVE_SETTINGS } from "@/app/api/admin/shop-settings/route";
import { GET as OWN_PAGE } from "@/app/api/public/picker/[token]/route";
import { POST as APPLY } from "@/app/api/public/picker-applications/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, notifications, pickers, shops } from "@/db/schema";
import { PICKER_TRAP_FIELD } from "@/domain/picker-values";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { withoutRandomDigits } from "./without-random-digits";

/** The shop's form "Become a picker" (#1186): sign-up, sign-up again, the page setting, and who sees the notification. */

const directory = mkdtempSync(join(tmpdir(), "metsanilo-picker-applications-"));
let database: Database;
let closeDatabase: () => void;
const cookies: Record<"admin" | "manager" | "staff", string> = { admin: "", manager: "", staff: "" };
let testNumber = 0;
let visitor = 0;

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickersVisible: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  const roles = { admin: "ADMIN", manager: "MANAGER", staff: "STAFF" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[keyof typeof roles, (typeof roles)[keyof typeof roles]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const answer = async (response: Response) => ({ status: response.status, body: await response.json(), cache: response.headers.get("cache-control") });
const newKey = () => `key-${Math.random().toString(36).slice(2)}-${Date.now()}`;

// Made-up people.
const mari = { name: "Mari Salo", mobile: "040 555 0132", town: "Ulvila", weekdays: false, evenings: true, weekends: true, hasCar: false, experience: "SOMETIMES", message: "Olen poiminut mustikoita lapsesta asti.", language: "fi", confirmedAdultInFinland: true };

async function apply(body: object, { origin = "http://localhost" as string | null, address = `198.51.100.${++visitor % 250}`, raw }: { origin?: string | null; address?: string; raw?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": address, host: "localhost" };
  if (origin) headers.origin = origin;
  return answer(await APPLY(new Request("http://localhost/api/public/picker-applications", { method: "POST", headers, body: raw ?? JSON.stringify({ idempotencyKey: newKey(), ...body }) })));
}
/** What a stranger sees: everything but the request's own correlation ID. */
const outside = ({ status, body, cache }: Awaited<ReturnType<typeof apply>>) => ({ status, body: { ...body, correlationId: undefined }, cache });

const admin = (path: string, init: RequestInit & { cookie?: string } = {}) => new Request(`http://localhost${path}`, { ...init, headers: { cookie: init.cookie ?? cookies.admin, "content-type": "application/json" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const onePicker = async (id: string) => answer(await GET_ONE(admin(`/api/admin/pickers/${id}`), params(id)));
const settle = async (id: string, body: object, cookie = cookies.admin) => answer(await PATCH(admin(`/api/admin/pickers/${id}`, { method: "PATCH", body: JSON.stringify({ action: "answers", ...body }), cookie }), params(id)));
const rows = () => database.select().from(pickers).where(eq(pickers.shopId, "shop-main"));
const pickerNotifications = () => database.select().from(notifications).where(eq(notifications.category, "NEW_PICKER"));
const setVisible = (pickersVisible: boolean) => database.update(shops).set({ pickersVisible }).where(eq(shops.id, "shop-main"));

describe("signing up in the shop", () => {
  it("saves a new number as New with its language and message, and tells staff without a name", async () => {
    const sent = await apply(mari);
    expect(sent).toMatchObject({ status: 201, body: { data: { received: true } }, cache: "no-store" });
    const [saved] = await rows();
    expect(saved).toMatchObject({ name: "Mari Salo", mobile: "+358405550132", town: "Ulvila", evenings: true, weekends: true, weekdays: false, status: "NEW", language: "fi", message: mari.message, pendingAnswersJson: null });
    const [notification] = await pickerNotifications();
    expect(notification).toMatchObject({ shopId: "shop-main", title: "New picker application", body: "Somebody signed up in the shop.", pickerId: saved.id });
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, saved.id));
    expect(audit.map(({ action, actor }) => [action, actor])).toEqual([["picker.applied", "public"]]);
    // Nothing that names the person, anywhere it is kept longer than the picker.
    expect(withoutRandomDigits([notification, audit])).not.toMatch(/Mari|Salo|0132|Ulvila|mustikoita/);
  });

  it("signs up once when the same send comes again, whatever it carries, also from a known number", async () => {
    const idempotencyKey = newKey();
    const first = await apply({ ...mari, idempotencyKey });
    // A stranger who reuses the key with other data learns nothing, and changes nothing.
    const again = await apply({ ...mari, idempotencyKey, name: "Someone Else", mobile: "040 555 0199" });
    expect(outside(again)).toEqual(outside(first));
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({ name: "Mari Salo", pendingAnswersJson: null });
    expect(await pickerNotifications()).toHaveLength(1);

    // A known number's sign-up, sent twice.
    const known = newKey();
    await apply({ ...mari, idempotencyKey: known, town: "Pori" });
    await apply({ ...mari, idempotencyKey: known, town: "Kokemäki" });
    expect(JSON.parse((await rows())[0].pendingAnswersJson!)).toMatchObject({ town: "Pori" });
    expect(await pickerNotifications()).toHaveLength(2);
  });

  it("[PICK-02] Everybody who signs up gets the same answer, so nobody can find out who is a picker", async () => {
    const statuses = ["NEW", "CALLED", "TEAM", "DECLINED"] as const;
    const fresh = outside(await apply({ ...mari, mobile: "040 555 0100" }));
    for (const [index, status] of statuses.entries()) {
      const mobile = `+3584055502${index}0`;
      await database.insert(pickers).values({ id: `known-${status}`, shopId: "shop-main", name: "Old Name", mobile, town: "Nakkila", weekends: true, hasCar: false, experience: "NEVER", status, createdAt: "2026-07-01T08:00:00.000Z", updatedAt: "2026-07-01T08:00:00.000Z" });
      expect(outside(await apply({ ...mari, mobile }))).toEqual(fresh);
      const [row] = await database.select().from(pickers).where(eq(pickers.id, `known-${status}`));
      expect(row, status).toMatchObject({ name: "Old Name", town: "Nakkila", status: status === "DECLINED" ? "NEW" : status, version: 2 });
      expect(JSON.parse(row.pendingAnswersJson!), status).toEqual({ name: "Mari Salo", town: "Ulvila", weekdays: false, evenings: true, weekends: true, hasCar: false, experience: "SOMETIMES", message: mari.message, language: "fi" });
    }
    const moves = await database.select({ detailsJson: auditEntries.detailsJson, actor: auditEntries.actor }).from(auditEntries).where(and(eq(auditEntries.entityId, "known-DECLINED"), eq(auditEntries.action, "picker.status_changed")));
    expect(moves.map(({ actor, detailsJson }) => [actor, JSON.parse(detailsJson)])).toEqual([["public", { changedFields: ["status"], from: "DECLINED", to: "NEW" }]]);
  });

  it("tells only what is wrong with a number in itself", async () => {
    expect(await apply({ ...mari, mobile: "040 55" })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { mobile: "PHONE_TOO_SHORT" } } });
    expect(await apply({ ...mari, mobile: "0600 123 456" })).toMatchObject({ status: 422, body: { fieldErrors: { mobile: "PHONE_SERVICE_NUMBER" } } });
    expect(await rows()).toHaveLength(0);
  });

  it("refuses wrong input: no time, no confirmation of age and home, an unknown language", async () => {
    for (const wrong of [{ weekdays: false, evenings: false, weekends: false }, { confirmedAdultInFinland: false }, { language: "sv" }, { name: "M" }, { experience: "ALWAYS" }]) {
      expect(await apply({ ...mari, ...wrong }), JSON.stringify(wrong)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await rows()).toHaveLength(0);
  });

  it("thanks a robot that filled in the trap field, and saves and tells nothing", async () => {
    expect(outside(await apply({ ...mari, [PICKER_TRAP_FIELD]: "https-spam" }))).toEqual(outside(await apply({ ...mari, mobile: "040 555 0177" })));
    expect((await rows()).map(({ mobile }) => mobile)).toEqual(["+358405550177"]);
    expect(await pickerNotifications()).toHaveLength(1);
  });

  it("[LNK-34] \"Become a picker\" is switched off: nobody new can sign up, but the team's links still work", async () => {
    await database.insert(pickers).values({ id: "team", shopId: "shop-main", name: "Team Member", mobile: "+358405550150", town: "Pori", weekends: true, hasCar: false, experience: "OFTEN", status: "TEAM", createdAt: "2026-07-01T08:00:00.000Z", updatedAt: "2026-07-01T08:00:00.000Z" });
    const token = (await answer(await LINK(admin("/api/admin/pickers/team/link", { method: "POST", body: "{}" }), params("team")))).body.data.path.split("/").at(-1) as string;
    await setVisible(false);
    const ownPage = await answer(await OWN_PAGE(new Request(`http://localhost/api/public/picker/${token}`, { headers: { "x-forwarded-for": "198.51.100.251" } }), { params: Promise.resolve({ token }) }));
    expect(ownPage).toMatchObject({ status: 200, body: { data: { firstName: "Team" } } });
    expect(await apply(mari)).toMatchObject({ status: 404, body: { code: "NOT_AVAILABLE" } });
    // A robot cannot tell a closed page from an open one by the trap either.
    expect(await apply({ ...mari, [PICKER_TRAP_FIELD]: "x" })).toMatchObject({ status: 404, body: { code: "NOT_AVAILABLE" } });
    expect((await rows()).map(({ id, status }) => [id, status])).toEqual([["team", "TEAM"]]);
    expect(await pickerNotifications()).toHaveLength(0);
    // Another shop's page being on does not open this one.
    expect((await database.select().from(shops).where(eq(shops.id, "shop-other")))[0].pickersVisible).toBe(true);
  });

  it("refuses another website, no origin, a body over 16 KB and the sixth send in 15 minutes", async () => {
    expect(await apply(mari, { origin: "https://example.invalid" })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await apply(mari, { origin: null })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await apply(mari, { raw: JSON.stringify({ ...mari, message: "x".repeat(17_000) }) })).toMatchObject({ status: 413 });
    for (let index = 0; index < 5; index++) expect((await apply({ ...mari, mobile: `040 555 03${index}0` }, { address: "203.0.113.9" })).status).toBe(201);
    expect(await apply({ ...mari, mobile: "040 555 0399" }, { address: "203.0.113.9" })).toMatchObject({ status: 429, body: { code: "TOO_MANY_REQUESTS" } });
  });
});

describe("new answers in the admin", () => {
  async function signedUpAgain() {
    await database.insert(pickers).values({ id: "sanna", shopId: "shop-main", name: "Sanna Virtanen", mobile: "+358405550142", town: "Nakkila", weekends: true, hasCar: false, experience: "SOMETIMES", status: "TEAM", createdAt: "2026-07-01T08:00:00.000Z", updatedAt: "2026-07-01T08:00:00.000Z" });
    await apply({ name: "Sanna Virtanen", mobile: "040 555 0142", town: "Pori", weekdays: false, evenings: true, weekends: true, hasCar: true, experience: "SOMETIMES", message: "Muutin Poriin.", language: "en", confirmedAdultInFinland: true });
    return (await onePicker("sanna")).body.data;
  }

  it("[PICK-03] The same number signs up again: no second person is made, and the old details stay until the manager chooses", async () => {
    const before = await signedUpAgain();
    expect(before).toMatchObject({ town: "Nakkila", pendingAnswers: { town: "Pori", evenings: true, hasCar: true, message: "Muutin Poriin.", language: "en" } });
    expect(await rows()).toHaveLength(1);
    expect(before).not.toHaveProperty("applicationKey");
    expect(before).not.toHaveProperty("pendingAnswersJson");
    expect(await settle("sanna", { choice: "use", expectedVersion: before.version - 1 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    const used = await settle("sanna", { choice: "use", expectedVersion: before.version });
    expect(used).toMatchObject({ status: 200, body: { data: { town: "Pori", evenings: true, hasCar: true, message: "Muutin Poriin.", language: "en", status: "TEAM", pendingAnswers: null } } });
    expect(await settle("sanna", { choice: "keep", expectedVersion: used.body.data.version })).toMatchObject({ status: 409, body: { code: "NO_NEW_ANSWERS" } });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.answers_used"));
    expect(entry.actor).toBe("admin");
    expect(JSON.parse(entry.detailsJson)).toEqual({ changedFields: ["town", "evenings", "hasCar", "message", "language"] });
  });

  it("keeps the old message when the new sign-up has none", async () => {
    await database.insert(pickers).values({ id: "sanna", shopId: "shop-main", name: "Sanna Virtanen", mobile: "+358405550142", town: "Nakkila", weekends: true, hasCar: false, experience: "SOMETIMES", message: "Minulla on oma ämpäri.", status: "TEAM", createdAt: "2026-07-01T08:00:00.000Z", updatedAt: "2026-07-01T08:00:00.000Z" });
    await apply({ name: "Sanna Virtanen", mobile: "040 555 0142", town: "Pori", weekdays: false, evenings: false, weekends: true, hasCar: false, experience: "SOMETIMES", message: "   ", language: "fi", confirmedAdultInFinland: true });
    const before = (await onePicker("sanna")).body.data;
    expect(await settle("sanna", { choice: "use", expectedVersion: before.version })).toMatchObject({ status: 200, body: { data: { town: "Pori", message: "Minulla on oma ämpäri." } } });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.answers_used"));
    expect(JSON.parse(entry.detailsJson)).toEqual({ changedFields: ["town", "language"] });
  });

  it("keeps the old answers when staff choose so", async () => {
    const before = await signedUpAgain();
    expect(await settle("sanna", { choice: "keep", expectedVersion: before.version })).toMatchObject({ status: 200, body: { data: { town: "Nakkila", hasCar: false, pendingAnswers: null } } });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.answers_kept"))).toHaveLength(1);
  });

  it("is only for people who may change pickers, and refuses a wrong choice", async () => {
    const before = await signedUpAgain();
    expect((await settle("sanna", { choice: "use", expectedVersion: before.version }, cookies.staff)).status).toBe(403);
    expect((await settle("sanna", { choice: "use", expectedVersion: before.version }, "")).status).toBe(401);
    expect(await settle("sanna", { choice: "both", expectedVersion: before.version })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
  });

  it("says in the list whether people can sign up in the shop", async () => {
    const visible = async () => (await answer(await LIST(admin("/api/admin/pickers")))).body.data.pageVisible;
    expect(await visible()).toBe(true);
    await setVisible(false);
    expect(await visible()).toBe(false);
  });

  it("names a sign-up as the reason in the delete window, also after it moved somebody from Not now to New", async () => {
    // One moment for each number of months: a sign-up writes its time and its move at the same moment.
    const now = new Date();
    const monthsAgo = (months: number) => { const day = new Date(now); day.setUTCMonth(day.getUTCMonth() - months); return day.toISOString(); };
    await database.insert(pickers).values([
      { id: "again-old", shopId: "shop-main", name: "Test A", mobile: "+358405550161", town: "Pori", weekends: true, hasCar: false, experience: "NEVER", status: "NEW", pendingAt: monthsAgo(13), pendingAnswersJson: "{}", createdAt: monthsAgo(20), updatedAt: monthsAgo(13) },
      { id: "again-new", shopId: "shop-main", name: "Test B", mobile: "+358405550162", town: "Pori", weekends: true, hasCar: false, experience: "NEVER", status: "NEW", pendingAt: monthsAgo(11), pendingAnswersJson: "{}", createdAt: monthsAgo(20), updatedAt: monthsAgo(11) },
      // Left the team 25 months ago, signed up again 2 months ago: kept for the later of the two times.
      { id: "left-again", shopId: "shop-main", name: "Test C", mobile: "+358405550163", town: "Pori", weekends: true, hasCar: false, experience: "NEVER", status: "NEW", pendingAt: monthsAgo(2), pendingAnswersJson: "{}", createdAt: monthsAgo(30), updatedAt: monthsAgo(2) },
    ]);
    const moved = (pickerId: string, from: string, to: string, createdAt: string, actor = "admin") => ({ id: `${pickerId}-${to}-${createdAt}`, shopId: "shop-main", actor, action: "picker.status_changed", entityType: "picker", entityId: pickerId, detailsJson: JSON.stringify({ changedFields: ["status"], from, to }), createdAt });
    await database.insert(auditEntries).values([
      moved("again-old", "NEW", "DECLINED", monthsAgo(15)), moved("again-old", "DECLINED", "NEW", monthsAgo(13), "public"),
      moved("again-new", "NEW", "DECLINED", monthsAgo(15)), moved("again-new", "DECLINED", "NEW", monthsAgo(11), "public"),
      moved("left-again", "CALLED", "TEAM", monthsAgo(29)), moved("left-again", "TEAM", "DECLINED", monthsAgo(25)), moved("left-again", "DECLINED", "NEW", monthsAgo(2), "public"),
    ]);
    const old = (await answer(await GET_OLD(admin("/api/admin/pickers/old")))).body.data.items;
    expect(old.map(({ id, reason }: { id: string; reason: string }) => [id, reason])).toEqual([["again-old", "SIGNED_UP_AGAIN"]]);
  });
});

describe("the notification about a sign-up", () => {
  const list = async (cookie: string) => (await answer(await NOTIFICATIONS(admin("/api/admin/notifications?state=ALL", { cookie })))).body.data;
  const unread = async (cookie: string) => (await answer(await SUMMARY(admin("/api/admin/navigation-summary", { cookie })))).body.data;

  it("reaches only people who may see pickers: Staff see neither it nor its number, and cannot open or mark it", async () => {
    await apply(mari);
    const [{ id }] = await pickerNotifications();
    const forManager = await list(cookies.manager);
    expect(forManager.items).toMatchObject([{ id, category: "NEW_PICKER", title: "New picker application", deepLink: expect.stringMatching(/^\/admin\/pickers\?open=/) }]);
    expect(forManager).toMatchObject({ allCount: 1, unreadCount: 1, categories: ["NEW_PICKER"] });
    expect(await unread(cookies.manager)).toMatchObject({ unreadCount: 1 });

    const forStaff = await list(cookies.staff);
    expect(forStaff).toMatchObject({ items: [], total: 0, allCount: 0, unreadCount: 0, categories: [] });
    expect(await unread(cookies.staff)).toMatchObject({ unreadCount: 0 });
    expect(await answer(await MARK_READ(admin(`/api/admin/notifications/${id}/read`, { method: "POST", cookie: cookies.staff }), params(id)))).toMatchObject({ status: 404 });
    expect(await answer(await MARK(admin("/api/admin/notifications", { method: "POST", cookie: cookies.staff, body: JSON.stringify({ action: "read", id }) })))).toMatchObject({ status: 404 });
    expect(await answer(await MARK(admin("/api/admin/notifications", { method: "POST", cookie: cookies.staff, body: JSON.stringify({ action: "mark-filtered-read", filters: { state: "UNREAD" } }) })))).toMatchObject({ status: 200, body: { data: { count: 0 } } });
    expect((await list(cookies.manager)).unreadCount).toBe(1);
  });

  it("stays without a link to open once the picker is deleted", async () => {
    await apply(mari);
    const [picker] = await rows();
    expect((await answer(await DELETE(admin(`/api/admin/pickers/${picker.id}?expectedVersion=${picker.version}`, { method: "DELETE" }), params(picker.id)))).status).toBe(200);
    expect((await list(cookies.admin)).items).toMatchObject([{ category: "NEW_PICKER", title: "New picker application", deepLink: null }]);
  });
});

describe("the page setting", () => {
  it("starts off, and is saved, audited and refused on a conflict like About us", async () => {
    // A shop after the release, before anybody turns the page on.
    await database.insert(shops).values({ id: "shop-new", slug: "new", nameFi: "N", nameEn: "N", timezone: "Europe/Helsinki", pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" });
    expect((await database.select().from(shops).where(eq(shops.id, "shop-new")))[0].pickersVisible).toBe(false);
    await setVisible(false);
    const save = async (body: object, cookie = cookies.admin) => answer(await SAVE_SETTINGS(admin("/api/admin/shop-settings", { method: "PUT", body: JSON.stringify(body), cookie })));
    expect(await save({ pickersVisible: true, expected: { pickersVisible: false } })).toMatchObject({ status: 200, body: { data: { pickersVisible: true } } });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "shop.settings_updated"));
    expect(entry).toMatchObject({ actor: "admin" });
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { pickersVisible: false }, after: { pickersVisible: true } });
    expect(await save({ pickersVisible: false, expected: { pickersVisible: false } })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await save({ pickersVisible: false }, cookies.staff)).status).toBe(403);
  });
});
