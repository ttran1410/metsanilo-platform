import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postFeedback } from "@/app/api/public/chat/feedback/route";
import { POST as postQuestion } from "@/app/api/public/chat/questions/route";
import { GET as getStart } from "@/app/api/public/chat/start/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { chatDailyCounts, chatUnknownQuestions, requestLimitKeys, requestLimits, shops } from "@/db/schema";
import { cleanUpOldData } from "@/domain/data-cleanup";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-chat-api-"));
let database: Database;
let closeDatabase: () => void;
let visitor = 0;

const use = (values: Record<string, string>) => { Object.assign(process.env, values); resetEnvForTests(); };
const shop = (id: string) => ({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, chatEnabled: true, contactPhone: "+358401234567", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" });

type Sent = { origin?: string | null; address?: string; raw?: string; site?: string; cookie?: string; preview?: boolean };
async function send(route: (request: Request) => Promise<Response>, path: string, body: object, { origin = "http://localhost", address = `198.51.100.${++visitor % 250}`, raw, cookie }: Sent = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": address, host: "localhost" };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  const response = await route(new Request(`http://localhost/api/public/chat/${path}`, { method: "POST", headers, body: raw ?? JSON.stringify(body) }));
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
}
const ask = (body: object, sent?: Sent) => send(postQuestion, "questions", body, sent);
const rate = (body: object, sent?: Sent) => send(postFeedback, "feedback", body, sent);
async function start(locale = "fi", { site, cookie, preview }: Sent = {}) {
  const headers: Record<string, string> = {};
  if (site) headers["sec-fetch-site"] = site;
  if (cookie) headers.cookie = cookie;
  const response = await getStart(new Request(`http://localhost/api/public/chat/start?locale=${locale}${preview ? "&preview=1" : ""}`, { headers }));
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
}
const counts = () => database.select().from(chatDailyCounts).orderBy(chatDailyCounts.shopId, chatDailyCounts.day, chatDailyCounts.topic);
const stored = () => database.select({ shopId: chatUnknownQuestions.shopId, language: chatUnknownQuestions.language, text: chatUnknownQuestions.text, count: chatUnknownQuestions.count, firstDay: chatUnknownQuestions.firstDay }).from(chatUnknownQuestions).orderBy(chatUnknownQuestions.text);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, "test.db")}`;
  use({ TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values([shop(SHOP), shop("shop-other")]);
});
beforeEach(async () => {
  // 21.30 in UTC is already the next day in Helsinki.
  vi.setSystemTime(new Date("2027-07-10T21:30:00.000Z"));
  use({ SHOP_ID: SHOP });
  await database.update(shops).set({ active: true, chatEnabled: true });
  for (const table of [chatDailyCounts, chatUnknownQuestions, requestLimits, requestLimitKeys]) await database.delete(table);
});
afterAll(() => {
  vi.useRealTimers();
  resetEnvForTests();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("the chat's answers (#1199)", () => {
  it("starts with a greeting, six topics and the shop's phone, never from a cache", async () => {
    const { status, cache, body } = await start("en");
    expect([status, cache]).toEqual([200, "no-store"]);
    expect(body.data.notice).toBeNull();
    expect(body.data.questions).toHaveLength(6);
    expect(JSON.stringify(body.data.contact)).toContain("+358401234567");
  });

  it("answers a paused shop with what to do and the phone number, not with an error", async () => {
    await database.update(shops).set({ active: false });
    const opened = await start("fi");
    expect(opened.status).toBe(200);
    expect(opened.body.data.notice).toContain("tauolla");
    expect(JSON.stringify(opened.body.data.contact)).toContain("+358401234567");
    const { status, body } = await ask({ locale: "fi", question: "Mitä marjoja teillä on nyt?" });
    // `staff` shows the contact from the start under the answer.
    expect([status, body.data.staff]).toEqual([200, true]);
    expect(body.data.blocks[0].text).toContain("tauolla");
  });

  it("counts each question for its topic on the shop's day, in one row however many come at once", async () => {
    await Promise.all(Array.from({ length: 5 }, () => ask({ locale: "en", topic: "pay" })));
    expect((await rate({ locale: "en", topic: "pay", helped: true })).status).toBe(200);
    expect((await rate({ locale: "en", topic: "pay", helped: false })).status).toBe(200);
    expect(await counts()).toEqual([{ shopId: SHOP, day: "2027-07-11", topic: "pay", asked: 5, helped: 1, notHelped: 1 }]);
  });

  it("keeps shops apart", async () => {
    use({ SHOP_ID: "shop-other" });
    await ask({ locale: "en", topic: "pay" });
    await ask({ locale: "en", question: "Do you sell honey jars?" });
    use({ SHOP_ID: SHOP });
    await ask({ locale: "en", topic: "pay" });
    expect((await counts()).map(({ shopId, topic, asked }) => [shopId, topic, asked])).toEqual([[SHOP, "pay", 1], ["shop-other", "none", 1], ["shop-other", "pay", 1]]);
    expect((await stored()).map(({ shopId }) => shopId)).toEqual(["shop-other"]);
    expect(await cleanUpOldData(database, "DASHBOARD", { dryRun: true, now: new Date("2028-12-01T10:00:00.000Z") })).toMatchObject({ chatCounts: 1, chatQuestions: 0 });
  });
});

describe("questions the chat did not understand (#1199)", () => {
  it("keeps them without names, numbers or addresses, in both languages, and adds the same one up", async () => {
    await ask({ locale: "fi", question: "Maija Virtanen täällä, myyttekö hilloa? 040 123 4567 maija@example.com" });
    // In lowercase, the two words before "täällä" are still taken as the name.
    await ask({ locale: "fi", question: "maija virtanen täällä, myyttekö hilloa?" });
    await ask({ locale: "en", question: "Hi, my name is John Smith. Do you sell jam? www.example.com" });
    expect(await stored()).toEqual([
      { shopId: SHOP, language: "en", text: "hi my name is do you sell jam", count: 1, firstDay: "2027-07-11" },
      { shopId: SHOP, language: "fi", text: "täällä myyttekö hilloa", count: 2, firstDay: "2027-07-11" },
    ]);
  });

  it("keeps nothing when nothing is left, or when the chat understood it, but still counts it", async () => {
    await ask({ locale: "en", question: "Maija Virtanen 0401234567" });
    await ask({ locale: "en", question: "How do I pay?" });
    expect(await stored()).toEqual([]);
    expect((await counts()).reduce((sum, { asked }) => sum + asked, 0)).toBe(2);
  });

  // The counts of topics go after 15 months.
  it("[PRIV-10] Questions the chat did not understand are deleted after 30 days", async () => {
    const row = (day: string, topic = "pay") => ({ shopId: SHOP, day, topic, asked: 1 });
    await database.insert(chatDailyCounts).values([row("2026-04-11"), row("2026-04-12")]);
    const question = (text: string, firstDay: string) => ({ id: text, shopId: SHOP, language: "fi" as const, text, firstDay, lastAskedAt: "2027-07-10T00:00:00.000Z" });
    await database.insert(chatUnknownQuestions).values([question("old", "2027-06-11"), question("new", "2027-06-12")]);
    // 2027-07-11 in Helsinki.
    expect(await cleanUpOldData(database, "DASHBOARD")).toMatchObject({ chatCounts: 1, chatQuestions: 1 });
    expect((await counts()).map(({ day }) => day)).toEqual(["2026-04-12"]);
    expect((await stored()).map(({ text }) => text)).toEqual(["new"]);
  });
});

describe("what the chat refuses (#1199)", () => {
  it("reaches no step of an order, because no shop has orders in the chat yet (#1210)", async () => {
    for (const body of [{ draft: {} }, { question: "yes", draft: { volumeMl: 10_000 } }]) {
      const { status, body: reply } = await ask({ locale: "en", ...body });
      expect([status, reply.code]).toEqual([409, "CHAT_OFF"]);
    }
    expect((await ask({ locale: "en", question: "I would like 10 litres" })).body.data.order).toBeUndefined();
    expect((await ask({ locale: "en", draft: { mobile: "0401234567" } })).status).toBe(422);
  });

  it("answers 409 CHAT_OFF on every route while the chat is off, and counts nothing", async () => {
    await database.update(shops).set({ chatEnabled: false });
    for (const { status, cache, body } of [await start(), await ask({ locale: "fi", topic: "pay" }), await rate({ locale: "fi", topic: "pay", helped: true })]) {
      expect([status, cache, body.code]).toEqual([409, "no-store", "CHAT_OFF"]);
    }
    expect(await counts()).toEqual([]);
  });

  it("refuses other websites, a missing origin, a big body and wrong input, never from a cache", async () => {
    expect(await start("fi", { site: "cross-site" })).toMatchObject({ status: 403, cache: "no-store", body: { code: "FORBIDDEN" } });
    expect(await start("de")).toMatchObject({ status: 422, cache: "no-store", body: { code: "VALIDATION_ERROR" } });
    for (const route of [ask, rate]) {
      expect(await route({ locale: "fi", topic: "pay", helped: true }, { origin: "https://example.invalid" })).toMatchObject({ status: 403, cache: "no-store", body: { code: "FORBIDDEN" } });
      expect(await route({ locale: "fi", topic: "pay", helped: true }, { origin: null })).toMatchObject({ status: 403, cache: "no-store", body: { code: "FORBIDDEN" } });
      expect(await route({}, { raw: JSON.stringify({ locale: "fi", question: "x".repeat(5_000) }) })).toMatchObject({ status: 413, cache: "no-store", body: { code: "PAYLOAD_TOO_LARGE" } });
      expect(await route({}, { raw: "{" })).toMatchObject({ status: 422, cache: "no-store" });
    }
    for (const body of [{ locale: "fi" }, { locale: "de", question: "Hei" }, { locale: "fi", question: " " }, { locale: "fi", question: "x".repeat(501) }, { locale: "fi", topic: "nothing" }, { locale: "fi", question: "Hei", extra: 1 }]) {
      expect(await ask(body), JSON.stringify(body).slice(0, 60)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    // A topic that only a button asks for has no answer to rate.
    for (const body of [{ locale: "fi", topic: "list", helped: true }, { locale: "fi", topic: "nothing", helped: true }, { locale: "fi", topic: "pay" }]) {
      expect(await rate(body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await counts()).toEqual([]);
  });

  it("refuses the 31st question in a minute from one visitor, and not another visitor's", async () => {
    for (let index = 0; index < 30; index++) expect((await ask({ locale: "fi", topic: "pay" }, { address: "203.0.113.9" })).status).toBe(200);
    expect(await ask({ locale: "fi", topic: "pay" }, { address: "203.0.113.9" })).toMatchObject({ status: 429, cache: "no-store", body: { code: "TOO_MANY_REQUESTS" } });
    expect((await rate({ locale: "fi", topic: "pay", helped: true }, { address: "203.0.113.9" })).status).toBe(200);
    expect((await ask({ locale: "fi", topic: "pay" }, { address: "203.0.113.10" })).status).toBe(200);
  });
});

describe("a preview of a look (#1200)", () => {
  let staff: string;
  let looks: string;
  beforeAll(async () => {
    looks = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "looks@example.test", password: "Disposable-test-password-435!", role: "CONTENT_CREATOR" })).headers.get("cookie")!;
    staff = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "staff@example.test", password: "Disposable-test-password-435!", role: "STAFF" })).headers.get("cookie")!;
  });

  it("answers staff who may change the look while the chat is off, and saves nothing", async () => {
    await database.update(shops).set({ chatEnabled: false });
    expect(await start("en", { cookie: looks, preview: true })).toMatchObject({ status: 200, body: { data: { questions: expect.any(Array) } } });
    expect(await ask({ locale: "en", topic: "pay", preview: true }, { cookie: looks })).toMatchObject({ status: 200, body: { data: { topic: "pay" } } });
    expect((await ask({ locale: "en", question: "Do you sell honey jars?", preview: true }, { cookie: looks })).status).toBe(200);
    expect([await counts(), await stored()]).toEqual([[], []]);
  });

  it("is refused without the permission or a session, and counts nothing", async () => {
    for (const [cookie, status] of [[staff, 403], [undefined, 401]] as const) {
      expect((await start("en", { cookie, preview: true })).status).toBe(status);
      const asked = await ask({ locale: "en", question: "Do you sell honey jars?", preview: true }, { cookie });
      expect([asked.status, asked.cache]).toEqual([status, "no-store"]);
    }
    expect([await counts(), await stored()]).toEqual([[], []]);
  });
});
