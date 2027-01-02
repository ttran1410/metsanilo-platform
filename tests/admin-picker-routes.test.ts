import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DELETE, GET as GET_ONE, PATCH } from "@/app/api/admin/pickers/[id]/route";
import { DELETE as DELETE_OLD, GET as GET_OLD } from "@/app/api/admin/pickers/old/route";
import { GET, POST } from "@/app/api/admin/pickers/route";
import { GET as SUMMARY } from "@/app/api/admin/navigation-summary/route";
import { POST as SIGN_UP } from "@/app/api/public/picker-applications/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, pickers, shops, userPermissions } from "@/db/schema";
import { anonymizeCustomer } from "@/domain/customers";
import { listOldPickers } from "@/domain/pickers";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { withoutRandomDigits } from "./without-random-digits";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-pickers-test-"));
let database: Database;
let closeDatabase: () => void;
const cookies: Record<"admin" | "manager" | "staff" | "content", string> = { admin: "", manager: "", staff: "", content: "" };
let testNumber = 0;
const at = "2026-08-01T08:00:00.000Z";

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
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  const roles = { admin: "ADMIN", manager: "MANAGER", staff: "STAFF", content: "CONTENT_CREATOR" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[keyof typeof roles, (typeof roles)[keyof typeof roles]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const base = "http://localhost/api/admin/pickers";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (url: string, method: string, body: unknown, cookie: string) => new Request(url, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const list = async (query = "", cookie = cookies.admin) => answer(await GET(new Request(`${base}${query}`, { headers: { cookie } })));
const add = async (body: object, cookie = cookies.admin) => answer(await POST(send(base, "POST", body, cookie)));
const change = async (id: string, body: object, cookie = cookies.admin) => answer(await PATCH(send(`${base}/${id}`, "PATCH", body, cookie), params(id)));
const remove = async (id: string, query: string, cookie = cookies.admin) => answer(await DELETE(new Request(`${base}/${id}${query}`, { method: "DELETE", headers: { cookie } }), params(id)));

/** Only the shop's form makes a New picker, so tests write one directly. */
const applied = (id: string, name: string, mobile: string, createdAt = at) => database.insert(pickers).values({ id, shopId: "shop-main", name, mobile, town: "Pori", weekends: true, hasCar: false, experience: "NEVER", createdAt, updatedAt: createdAt });
const getOne = async (id: string, cookie = cookies.admin) => answer(await GET_ONE(new Request(`${base}/${id}`, { headers: { cookie } }), params(id)));

const juha = { name: "Juha Lehto", mobile: "040 555 0141", town: "Pori", weekdays: true, evenings: true, weekends: false, hasCar: true, experience: "OFTEN", confirmedAdultInFinland: true };
const mari = { name: "Mari Salo", mobile: "040 555 0132", town: "Ulvila", weekdays: false, evenings: true, weekends: true, hasCar: false, experience: "SOMETIMES", confirmedAdultInFinland: true };
const juhaDetails = { ...juha, confirmedAdultInFinland: undefined };

describe("who may see and change pickers", () => {
  it("[PICK-05] Staff and content creators cannot see pickers, unless an admin lets them", async () => {
    expect((await list("", cookies.admin)).status).toBe(200);
    expect((await list("", cookies.manager)).status).toBe(200);
    expect((await add(juha, cookies.manager)).status).toBe(201);
    for (const cookie of [cookies.staff, cookies.content]) {
      expect(await list("", cookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
      expect((await add(mari, cookie)).status).toBe(403);
    }
    expect(await list("", "")).toMatchObject({ status: 401, body: { code: "UNAUTHORIZED" } });
    expect((await add(mari, "")).status).toBe(401);
    const [{ id }] = await database.select({ id: pickers.id }).from(pickers);
    expect((await change(id, { action: "note", note: "x", expectedVersion: 1 }, cookies.staff)).status).toBe(403);
    expect((await remove(id, "?expectedVersion=1", cookies.content)).status).toBe(403);
    expect((await remove(id, "?expectedVersion=1", "")).status).toBe(401);
    expect((await change(id, { action: "note", note: "x", expectedVersion: 1 }, "")).status).toBe(401);
    expect((await getOne(id, "")).status).toBe(401);
    expect((await getOne(id, cookies.staff)).status).toBe(403);
    // The permission comes before the record, so nobody learns which IDs exist.
    expect((await getOne("missing", cookies.staff)).status).toBe(403);
    // An admin lets these two look.
    await database.insert(userPermissions).values(["staff", "content"].map((userId) => ({ id: userId, shopId: "shop-main", userId, permission: "pickers.read", granted: true, updatedAt: at })));
    for (const cookie of [cookies.staff, cookies.content]) {
      expect((await list("", cookie)).status).toBe(200);
      expect((await getOne(id, cookie)).status).toBe(200);
      expect((await add(mari, cookie)).status).toBe(403);
    }
  });

  it("counts the people to decide in the menu only for a reader of pickers", async () => {
    await applied("new", "Uusi Hakija", "+358405550150");
    await add(juha);
    const team = (await add(mari)).body.data;
    await change(team.id, { action: "status", status: "TEAM", expectedVersion: 1 });
    const declined = (await add({ ...mari, mobile: "040 555 0160" })).body.data;
    await change(declined.id, { action: "status", status: "DECLINED", expectedVersion: 1 });
    const summary = async (cookie: string) => (await answer(await SUMMARY(new Request("http://localhost/api/admin/navigation-summary", { headers: { cookie } })))).body.data;
    expect(await summary(cookies.manager)).toMatchObject({ pickersToDecideCount: 2 });
    expect(await summary(cookies.staff)).not.toHaveProperty("pickersToDecideCount");
  });
});

describe("adding a picker", () => {
  it("adds a person who called as Called, with the number saved in one form", async () => {
    const added = await add(juha);
    expect(added).toMatchObject({ status: 201, body: { data: { name: "Juha Lehto", mobile: "+358405550141", status: "CALLED", version: 1, note: null, message: null } } });
    expect(added.body.data).not.toHaveProperty("shopId");
  });

  it("[PICK-01] Only a person who is 18 or over and lives in Finland can become a picker", async () => {
    expect(await add({ ...juha, confirmedAdultInFinland: false })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { confirmedAdultInFinland: "REQUIRED" } } });
    expect(await add({ ...juha, confirmedAdultInFinland: undefined })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    // The same in the shop's own form.
    await database.update(shops).set({ pickersVisible: true });
    const signUp = async (body: object) => answer(await SIGN_UP(new Request("http://localhost/api/public/picker-applications", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": "198.51.100.7" }, body: JSON.stringify({ ...juha, language: "fi", idempotencyKey: "key-of-this-form-1", ...body }) })));
    for (const confirmedAdultInFinland of [false, undefined]) expect(await signUp({ confirmedAdultInFinland })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await database.select().from(pickers)).toEqual([]);
    expect((await signUp({})).status).toBe(201);
    expect((await add({ ...mari })).status).toBe(201);
  });

  it("refuses wrong input", async () => {
    expect((await add({ ...juha, experience: "SELDOM" })).status).toBe(422);
    expect((await add({ ...juha, weekdays: false, evenings: false, weekends: false })).status).toBe(422);
    expect((await add({ ...juha, name: " " })).status).toBe(422);
    expect(await add({ ...juha, mobile: "040" })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { mobile: "PHONE_TOO_SHORT" } } });
    expect((await POST(new Request(base, { method: "POST", headers: { cookie: cookies.admin, "content-type": "application/json" }, body: "{" }))).status).toBe(422);
    const { id } = (await add(juha)).body.data;
    expect((await PATCH(new Request(`${base}/${id}`, { method: "PATCH", headers: { cookie: cookies.admin, "content-type": "application/json" }, body: "{" }), params(id))).status).toBe(422);
  });

  it("refuses a number that another picker has, in any way of typing, and names that picker", async () => {
    const first = (await add(juha)).body.data;
    for (const mobile of ["+358 40 555 0141", "0405550141", "+358405550141"]) {
      expect(await add({ ...mari, mobile })).toMatchObject({ status: 409, body: { code: "PICKER_PHONE_TAKEN", detail: { pickerId: first.id } } });
    }
    const second = (await add(mari)).body.data;
    expect(await change(second.id, { action: "update", ...mari, mobile: "+358 40 555 0141", expectedVersion: 1 })).toMatchObject({ status: 409, body: { code: "PICKER_PHONE_TAKEN", detail: { pickerId: first.id } } });
  });
});

describe("changing a picker", () => {
  it("saves details, a note and a status, each with the version it was read with", async () => {
    const { id } = (await add(juha)).body.data;
    const edited = await change(id, { action: "update", ...juhaDetails, town: "Rauma", mobile: "+358 40 555 0141", expectedVersion: 1 });
    expect(edited).toMatchObject({ status: 200, body: { data: { town: "Rauma", mobile: "+358405550141", version: 2 } } });
    expect(await change(id, { action: "note", note: "  Comes with her sister.  ", expectedVersion: 2 })).toMatchObject({ status: 200, body: { data: { note: "Comes with her sister.", version: 3 } } });
    expect(await change(id, { action: "status", status: "TEAM", expectedVersion: 3 })).toMatchObject({ status: 200, body: { data: { status: "TEAM", version: 4 } } });
    expect(await change(id, { action: "status", status: "DECLINED", expectedVersion: 4 })).toMatchObject({ status: 200, body: { data: { status: "DECLINED" } } });
    expect(await change(id, { action: "status", status: "TEAM", expectedVersion: 5 })).toMatchObject({ status: 200, body: { data: { status: "TEAM" } } });
  });

  it("moves a New applicant to Called, and changes nothing for the same details typed another way", async () => {
    await applied("new", "Uusi Hakija", "+358405550150");
    expect(await change("new", { action: "status", status: "CALLED", expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { status: "CALLED", version: 2 } } });
    const same = { name: "Uusi Hakija", mobile: "040 555 0150", town: "Pori", weekdays: false, evenings: false, weekends: true, hasCar: false, experience: "NEVER" };
    expect(await change("new", { action: "update", ...same, expectedVersion: 2 })).toMatchObject({ status: 200, body: { data: { version: 2 } } });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, "new"))).map(({ action }) => action)).toEqual(["picker.status_changed"]);
  });

  it("refuses a status that cannot follow, such as Called after In the team", async () => {
    const { id } = (await add(juha)).body.data;
    await change(id, { action: "status", status: "TEAM", expectedVersion: 1 });
    expect(await change(id, { action: "status", status: "CALLED", expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "INVALID_TRANSITION" } });
    expect(await change(id, { action: "status", status: "NEW", expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "INVALID_TRANSITION" } });
  });

  it("refuses an old version and names who changed what", async () => {
    const { id, updatedAt } = (await add(juha)).body.data;
    await change(id, { action: "update", ...juhaDetails, town: "Rauma", expectedVersion: 1, expectedUpdatedAt: updatedAt }, cookies.manager);
    expect(await change(id, { action: "update", ...juhaDetails, hasCar: false, expectedVersion: 1, expectedUpdatedAt: updatedAt })).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["town"], updatedBy: "manager@example.test" } } });
    expect(await change(id, { action: "note", note: "x", expectedVersion: 1, expectedUpdatedAt: updatedAt })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await change(id, { action: "status", status: "TEAM", expectedVersion: 1, expectedUpdatedAt: updatedAt })).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["town"] } } });
    expect(await remove(id, `?expectedVersion=1&expectedUpdatedAt=${encodeURIComponent(updatedAt)}`)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await change(id, { action: "note", note: "x" })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await change(id, { action: "move", expectedVersion: 2 })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
  });

  it("deletes a picker in any status after a check of the version", async () => {
    const { id } = (await add(juha)).body.data;
    await change(id, { action: "status", status: "TEAM", expectedVersion: 1 });
    expect(await remove(id, "")).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await remove(id, "?expectedVersion=2")).toMatchObject({ status: 200, body: { data: { deleted: true, id } } });
    expect(await database.select().from(pickers)).toEqual([]);
    expect((await answer(await GET_ONE(new Request(`${base}/${id}`, { headers: { cookie: cookies.admin } }), params(id)))).status).toBe(404);
  });

  it("writes who did what in the audit log, without the picker's name, phone, town or note", async () => {
    const { id } = (await add(juha)).body.data;
    await change(id, { action: "update", ...juhaDetails, town: "Rauma", expectedVersion: 1 });
    await change(id, { action: "note", note: "Secret note", expectedVersion: 2 });
    await change(id, { action: "status", status: "TEAM", expectedVersion: 3 }, cookies.manager);
    await remove(id, "?expectedVersion=4");
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.entityId, id));
    expect(entries.map(({ action, actor, entityType }) => ({ action, actor, entityType })).sort((a, b) => a.action.localeCompare(b.action))).toEqual([
      { action: "picker.created", actor: "admin", entityType: "picker" },
      { action: "picker.deleted", actor: "admin", entityType: "picker" },
      { action: "picker.note_saved", actor: "admin", entityType: "picker" },
      { action: "picker.status_changed", actor: "manager", entityType: "picker" },
      { action: "picker.updated", actor: "admin", entityType: "picker" },
    ]);
    for (const { detailsJson } of entries) expect(withoutRandomDigits(detailsJson)).not.toMatch(/Juha|Lehto|555|Pori|Rauma|Secret/);
  });
});

describe("the list", () => {
  it("searches by name, phone or town, filters, counts every view and pages", async () => {
    await applied("new", "Uusi Hakija", "+358405550150", "2026-07-01T08:00:00.000Z");
    await applied("newer", "Toinen Hakija", "+358405550151", "2026-07-02T08:00:00.000Z");
    const juhaId = (await add(juha)).body.data.id;
    const mariId = (await add(mari)).body.data.id;
    await add({ ...mari, name: "Olli Ranta", mobile: "040 555 0144", town: "Harjavalta", weekends: true, hasCar: true });
    await change(juhaId, { action: "status", status: "TEAM", expectedVersion: 1 });
    await change(mariId, { action: "status", status: "DECLINED", expectedVersion: 1 });
    const names = (body: { data: { items: Array<{ name: string }> } }) => body.data.items.map(({ name }) => name);
    const all = await list();
    expect(all.body.data).toMatchObject({ total: 5, summary: { all: 5, decide: 3, team: 1, declined: 1 } });
    // New, then Called, the team and Not now, the newest first in each.
    expect(names(all.body)).toEqual(["Toinen Hakija", "Uusi Hakija", "Olli Ranta", "Juha Lehto", "Mari Salo"]);
    expect(names((await list("?q=ulvila")).body)).toEqual(["Mari Salo"]);
    expect(names((await list("?q=lehto")).body)).toEqual(["Juha Lehto"]);
    expect(names((await list(`?q=${encodeURIComponent("+358 40 555 0144")}`)).body)).toEqual(["Olli Ranta"]);
    expect(names((await list("?q=0405550144")).body)).toEqual(["Olli Ranta"]);
    expect(names((await list("?view=team")).body)).toEqual(["Juha Lehto"]);
    expect(names((await list("?view=decide")).body)).toEqual(["Toinen Hakija", "Uusi Hakija", "Olli Ranta"]);
    expect(names((await list("?canCome=weekdays")).body)).toEqual(["Juha Lehto"]);
    expect(names((await list("?canCome=weekends&car=no")).body)).toEqual(["Toinen Hakija", "Uusi Hakija", "Mari Salo"]);
    expect(names((await list("?car=yes")).body)).toEqual(["Olli Ranta", "Juha Lehto"]);
    const filtered = await list("?q=nobody");
    expect(filtered.body.data).toMatchObject({ total: 0, items: [], summary: { all: 5 } });
    expect((await list("?pageSize=2&page=3")).body.data).toMatchObject({ total: 5, page: 3, items: [{ name: "Mari Salo" }] });
    // A page past the end shows the last one.
    expect((await list("?pageSize=2&page=9")).body.data).toMatchObject({ page: 3, items: [{ name: "Mari Salo" }] });
    expect((await list("?view=old")).status).toBe(422);
    expect((await list("?car=maybe")).status).toBe(422);
  });

  it("shows only this shop's pickers", async () => {
    await database.insert(pickers).values({ id: "foreign", shopId: "shop-other", name: "Other Shop", mobile: "+358405550141", town: "Turku", weekdays: true, hasCar: true, experience: "NEVER", createdAt: at, updatedAt: at });
    // The other shop has the same number, which does not stop this shop.
    expect((await add(juha)).status).toBe(201);
    expect((await list()).body.data.summary.all).toBe(1);
    expect((await answer(await GET_ONE(new Request(`${base}/foreign`, { headers: { cookie: cookies.admin } }), params("foreign")))).status).toBe(404);
    expect((await change("foreign", { action: "note", note: "x", expectedVersion: 1 })).status).toBe(404);
    expect((await remove("foreign", "?expectedVersion=1")).status).toBe(404);
  });
});

describe("a picker who is also a customer", () => {
  it("is kept apart: adding, changing and deleting the picker leaves the customer as it was", async () => {
    await database.insert(customers).values({ id: "customer", shopId: "shop-main", name: "Juha Lehto", mobile: "+358405550141", createdAt: at, updatedAt: at });
    const before = await database.select().from(customers);
    const { id } = (await add(juha)).body.data;
    await change(id, { action: "update", ...juhaDetails, name: "Juha L.", expectedVersion: 1 });
    await remove(id, "?expectedVersion=2");
    expect(await database.select().from(customers)).toEqual(before);
  });

  it("[LNK-33] A picker is also a customer: deleting one does not touch the other", async () => {
    await database.insert(customers).values({ id: "customer", shopId: "shop-main", name: "Juha Lehto", mobile: "+358405550141", createdAt: at, updatedAt: at });
    const added = (await add(juha)).body.data;
    await anonymizeCustomer(database, "customer", "admin");
    expect((await database.select().from(customers))[0].name).not.toBe("Juha Lehto");
    const [kept] = await database.select().from(pickers);
    expect(kept).toMatchObject({ id: added.id, name: "Juha Lehto", mobile: "+358405550141", version: 1 });

    // The other way round, with another person.
    await database.insert(customers).values({ id: "mari", shopId: "shop-main", name: "Mari Salo", mobile: "+358405550132", createdAt: at, updatedAt: at });
    const customersBefore = await database.select().from(customers);
    expect((await remove((await add(mari)).body.data.id, "?expectedVersion=1")).status).toBe(200);
    expect((await database.select().from(pickers)).map(({ name }) => name)).toEqual(["Juha Lehto"]);
    expect(await database.select().from(customers)).toEqual(customersBefore);
  });
});

describe("pickers the privacy notice says are deleted by now", () => {
  const monthsAgo = (months: number) => { const day = new Date(); day.setUTCMonth(day.getUTCMonth() - months); return day.toISOString(); };
  /** A status change as `changePickerStatus` writes it, at a time in the past. */
  const moved = (pickerId: string, from: string, to: string, createdAt: string, shopId = "shop-main") => database.insert(auditEntries).values({ id: `${pickerId}-${to}-${createdAt}`, shopId, actor: "admin", action: "picker.status_changed", entityType: "picker", entityId: pickerId, detailsJson: JSON.stringify({ changedFields: ["status"], from, to }), createdAt });
  const person = (id: string, status: "NEW" | "CALLED" | "TEAM" | "DECLINED", createdAt: string, shopId = "shop-main") => database.insert(pickers).values({ id, shopId, name: `Test Person ${id}`, mobile: `+35840555${String(testNumber).padStart(2, "0")}${id.length}${id.charCodeAt(0) % 10}${id.charCodeAt(id.length - 1) % 10}`, town: "Pori", weekends: true, hasCar: false, experience: "NEVER", status, createdAt, updatedAt: createdAt });
  const old = async (cookie = cookies.admin) => answer(await GET_OLD(new Request(`${base}/old`, { headers: { cookie } })));
  const removeOld = async (body: unknown, cookie = cookies.admin) => answer(await DELETE_OLD(send(`${base}/old`, "DELETE", body, cookie)));

  async function seed() {
    await person("added-old", "NEW", monthsAgo(13));
    await person("added-new", "NEW", monthsAgo(11));
    // Applied long ago, but answered lately: the 12 months count from the answer.
    await person("answered-new", "CALLED", monthsAgo(14));
    await moved("answered-new", "NEW", "CALLED", monthsAgo(2));
    await person("answered-old", "DECLINED", monthsAgo(15));
    await moved("answered-old", "NEW", "DECLINED", monthsAgo(13));
    // Left the team 25 months ago, and 13 months ago: only the first is past 24 months.
    await person("left-old", "DECLINED", monthsAgo(30));
    await moved("left-old", "CALLED", "TEAM", monthsAgo(29));
    await moved("left-old", "TEAM", "DECLINED", monthsAgo(25));
    await person("left-new", "DECLINED", monthsAgo(30));
    await moved("left-new", "CALLED", "TEAM", monthsAgo(29));
    await moved("left-new", "TEAM", "DECLINED", monthsAgo(13));
    await person("team", "TEAM", monthsAgo(40));
    await person("other-shop", "NEW", monthsAgo(20), "shop-other");
  }

  it("finds applications after 12 months and people who left the team after 24, never the team or another shop", async () => {
    await seed();
    const { status, body } = await old();
    expect(status).toBe(200);
    expect(body.data.items.map(({ id, reason }: { id: string; reason: string }) => [id, reason])).toEqual([["left-old", "LEFT_TEAM"], ["added-old", "ADDED"], ["answered-old", "ANSWERED"]]);
  });

  it("counts by the shop's date: kept on the last day, old the day after", async () => {
    // 23.30 UTC on 31 December 2025 is already 1 January 2026 in Helsinki.
    await person("edge", "NEW", "2025-12-31T23:30:00.000Z");
    const context = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
    const on = async (iso: string) => (await listOldPickers(database, context, { now: new Date(iso) })).items.map(({ id }) => id);
    expect(await on("2027-01-01T21:00:00.000Z")).toEqual([]);
    expect(await on("2027-01-01T22:30:00.000Z")).toEqual(["edge"]);
  });

  // The history says how many, without who.
  it("[PRIV-12] Old pickers are shown to staff, who delete them: 12 months after applying, or 24 months after leaving the team", async () => {
    await seed();
    const shown = (await old()).body.data.items as Array<{ id: string; version: number }>;
    expect(shown.map(({ id }) => id).sort()).toEqual(["added-old", "answered-old", "left-old"]);
    expect(await database.$count(pickers)).toBe(8);
    // A picker that is not old is never deleted, even when it is sent.
    const { status, body } = await removeOld({ pickers: [...shown.map(({ id, version }) => ({ id, expectedVersion: version })), { id: "team", expectedVersion: 1 }, { id: "other-shop", expectedVersion: 1 }] }, cookies.manager);
    expect(status).toBe(200);
    expect(body.data).toEqual({ deleted: 3 });
    expect((await database.select({ id: pickers.id }).from(pickers)).map(({ id }) => id).sort()).toEqual(["added-new", "answered-new", "left-new", "other-shop", "team"]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.old_deleted"));
    expect(entry).toMatchObject({ actor: "manager", shopId: "shop-main", entityType: "picker" });
    expect(JSON.parse(entry.detailsJson)).toEqual({ count: 3, applications: 2, formerTeam: 1, tripAnswers: 0, purchasesKept: 0 });
    expect(entry.detailsJson + entry.entityId).not.toMatch(/Test Person|added-old|left-old|\+358/);
    expect((await old()).body.data.items).toEqual([]);
  });

  it("deletes nothing when one of them changed meanwhile, such as joining the team", async () => {
    await seed();
    const shown = (await old()).body.data.items as Array<{ id: string; version: number }>;
    expect((await change("added-old", { action: "status", status: "TEAM", expectedVersion: 1 })).status).toBe(200);
    expect(await removeOld({ pickers: shown.map(({ id, version }) => ({ id, expectedVersion: version })) })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await database.$count(pickers)).toBe(8);
    expect((await old()).body.data.items.map(({ id }: { id: string }) => id)).toEqual(["left-old", "answered-old"]);
  });

  it("is only for people who may change pickers, and refuses wrong input", async () => {
    await seed();
    for (const cookie of [cookies.staff, cookies.content]) {
      expect((await old(cookie)).status).toBe(403);
      expect((await removeOld({ pickers: [{ id: "added-old", expectedVersion: 1 }] }, cookie)).status).toBe(403);
    }
    expect((await old("")).status).toBe(401);
    expect((await removeOld({ pickers: [{ id: "added-old", expectedVersion: 1 }] }, "")).status).toBe(401);
    for (const body of [{}, { pickers: [] }, { pickers: [{ id: "added-old" }] }, { pickers: [{ id: "added-old", expectedVersion: "1" }] }]) {
      expect(await removeOld(body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await database.$count(pickers)).toBe(8);
  });
});
