import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, reviews, shops, users } from "@/db/schema";
import { DELETE, GET, PATCH, PUT } from "@/app/api/admin/reviews/route";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1112: a decision made on an old copy of a review never replaces what somebody else did meanwhile.

const SHOP = "shop-main";
const READ_AT = "2026-08-01T10:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-review-conflict-test-"));
let database: Database;
let close: () => void;
let maija: string;
let pekka: string;

beforeEach(async () => {
  process.env.TURSO_DATABASE_URL = `file:${join(directory, `${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Help", pickupTime: "20:00" });
  await database.insert(customers).values({ id: "c1", shopId: SHOP, name: "Aino", mobile: "+358405550101", createdAt: READ_AT, updatedAt: READ_AT });
  await database.insert(reviews).values(["r1", "r2"].map((id) => ({ id, shopId: SHOP, displayName: "Aino", rating: 5, originalText: "Good berries", publicationAcknowledgement: true, createdAt: READ_AT, updatedAt: READ_AT })));
  const signIn = async (id: string, name: string) => {
    const session = await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role: "ADMIN", email: `${id}@example.test`, password: "Disposable-test-password-349!" });
    await database.update(users).set({ displayName: name }).where(eq(users.id, id));
    return session.headers.get("cookie")!;
  };
  maija = await signIn("maija", "Maija");
  pekka = await signIn("pekka", "Pekka");
});
afterEach(() => { vi.useRealTimers(); close(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const request = (cookie: string, method: string, body: unknown) => new Request("http://localhost/api/admin/reviews", { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const patch = async (cookie: string, body: Record<string, unknown>) => answer(await PATCH(request(cookie, "PATCH", { id: "r1", ...body })));
const put = async (cookie: string, body: Record<string, unknown>) => answer(await PUT(request(cookie, "PUT", { id: "r1", ...body })));
const remove = async (cookie: string, expectedUpdatedAt?: string) => answer(await DELETE(new Request(`http://localhost/api/admin/reviews?${new URLSearchParams({ id: "r1", ...(expectedUpdatedAt && { expectedUpdatedAt }) })}`, { method: "DELETE", headers: { cookie } })));
const stored = (id = "r1") => database.query.reviews.findFirst({ where: eq(reviews.id, id) });

const COMMANDS: Array<[string, (expectedUpdatedAt?: string) => Promise<{ status: number; body: { code?: string } }>]> = [
  ["a decision", (expectedUpdatedAt) => patch(pekka, { status: "APPROVED", expectedUpdatedAt })],
  ["featuring", (expectedUpdatedAt) => patch(pekka, { featured: false, expectedUpdatedAt })],
  ["how it came through", (expectedUpdatedAt) => put(pekka, { acknowledgementSource: "PHONE", expectedUpdatedAt })],
  ["the reply", (expectedUpdatedAt) => patch(pekka, { sellerReplyText: "Thanks", expectedUpdatedAt })],
  ["the agreement", (expectedUpdatedAt) => patch(pekka, { confirmSource: "PHONE", expectedUpdatedAt })],
  ["the buyer link", (expectedUpdatedAt) => patch(pekka, { action: "link_identity", customerId: "c1", expectedUpdatedAt })],
  ["the public name", (expectedUpdatedAt) => patch(pekka, { action: "publication_identity", isAnonymous: true, consentSource: "PHONE", consentNote: "Asked by phone", expectedUpdatedAt })],
  ["the details", (expectedUpdatedAt) => put(pekka, { displayName: "Aino K.", expectedUpdatedAt })],
  ["the details with the name", (expectedUpdatedAt) => put(pekka, { displayName: "Aino K.", action: "publication_identity", isAnonymous: true, consentSource: "PHONE", consentNote: "Asked by phone", expectedUpdatedAt })],
  ["many decisions", (expectedUpdatedAt) => patch(pekka, { action: "bulk_moderate", status: "APPROVED", reviews: [{ id: "r2", expectedUpdatedAt: READ_AT }, { id: "r1", expectedUpdatedAt }] })],
  ["a deletion", (expectedUpdatedAt) => remove(pekka, expectedUpdatedAt)],
];

describe("two people change one review", () => {
  it("does not publish a review that a colleague rejected meanwhile, and says who did", async () => {
    const rejected = await patch(maija, { status: "REJECTED", rejectionReason: "SPAM", expectedUpdatedAt: READ_AT });
    expect(rejected.status).toBe(200);

    expect(await patch(pekka, { status: "APPROVED", expectedUpdatedAt: READ_AT })).toMatchObject({
      status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["status", "rejectionReason"], updatedBy: "Maija", updatedAt: rejected.body.data.updatedAt } },
    });
    expect(await stored()).toMatchObject({ status: "REJECTED", rejectionReason: "SPAM", moderatedBy: "maija" });

    // Someone who has read the rejection may still publish it.
    expect(await patch(pekka, { status: "APPROVED", expectedUpdatedAt: rejected.body.data.updatedAt })).toMatchObject({ status: 200, body: { data: { status: "APPROVED" } } });
  });

  it.each(COMMANDS)("refuses %s from an old copy and changes nothing", async (_name, send) => {
    await patch(maija, { sellerReplyText: "Hers", expectedUpdatedAt: READ_AT });
    const before = [await stored(), await stored("r2"), await database.select().from(auditEntries)];
    expect(await send(READ_AT)).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["sellerReplyText"], updatedBy: "Maija" } } });
    expect([await stored(), await stored("r2"), await database.select().from(auditEntries)]).toEqual(before);
  });

  it.each(COMMANDS)("does %s from the copy that is still current", async (_name, send) => {
    expect((await send(READ_AT)).status).toBe(200);
  });

  it.each(COMMANDS)("refuses %s that does not say which copy it was made on", async (_name, send) => {
    expect(await send()).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await stored()).toMatchObject({ status: "PENDING", updatedAt: READ_AT });
  });

  it("tells two changes in the same millisecond apart", async () => {
    vi.useFakeTimers({ now: new Date(), toFake: ["Date"] });
    const first = await patch(maija, { sellerReplyText: "First", expectedUpdatedAt: READ_AT });
    const second = await patch(maija, { sellerReplyText: "Second", expectedUpdatedAt: first.body.data.updatedAt });
    expect(second.body.data.updatedAt > first.body.data.updatedAt).toBe(true);
    expect((await patch(pekka, { status: "APPROVED", expectedUpdatedAt: first.body.data.updatedAt })).status).toBe(409);
  });

  it("lets only one of two simultaneous decisions through", async () => {
    const results = await Promise.all([patch(maija, { status: "REJECTED", expectedUpdatedAt: READ_AT }), patch(pekka, { status: "APPROVED", expectedUpdatedAt: READ_AT })]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("names every change since the copy was read, and the last person", async () => {
    const first = await patch(maija, { sellerReplyText: "Hers", expectedUpdatedAt: READ_AT });
    await put(pekka, { displayName: "Aino K.", expectedUpdatedAt: first.body.data.updatedAt });
    const { body } = await patch(maija, { status: "APPROVED", expectedUpdatedAt: READ_AT });
    expect(body.detail).toMatchObject({ updatedBy: "Pekka" });
    expect([...body.detail.changedFields].sort()).toEqual(["displayName", "sellerReplyText"]);
  });

  it("says that nobody is known when no entry names the change", async () => {
    await database.update(reviews).set({ isAnonymous: true, updatedAt: "2026-08-02T10:00:00.000Z" }).where(eq(reviews.id, "r1"));
    expect(await patch(pekka, { status: "APPROVED", expectedUpdatedAt: READ_AT })).toMatchObject({ status: 409, body: { detail: { changedFields: [], updatedBy: null, updatedAt: null } } });
  });

  it("keeps the changed words out of the audit entry (#742)", async () => {
    await patch(maija, { sellerReplyText: "Private words", expectedUpdatedAt: READ_AT });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "r1"));
    expect(JSON.parse(entry.detailsJson!)).toMatchObject({ changedFields: ["sellerReplyText"] });
    expect(entry.detailsJson).not.toContain("Private words");
  });

  it("gives the version with the list and with one review", async () => {
    const read = async (query: string) => (await (await GET(new Request(`http://localhost/api/admin/reviews?${query}`, { headers: { cookie: maija } }))).json()).data;
    expect((await read("page=1")).items[0].updatedAt).toBe(READ_AT);
    expect((await read("id=r1")).review.updatedAt).toBe(READ_AT);
  });
});
