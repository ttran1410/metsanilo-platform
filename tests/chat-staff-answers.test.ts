import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE, GET as ONE, PATCH } from "@/app/api/admin/chat/topics/[key]/route";
import { GET as LIST, POST as ADD } from "@/app/api/admin/chat/topics/route";
import { POST as TRY } from "@/app/api/admin/chat/try/route";
import { POST as TEACH } from "@/app/api/admin/chat/unknown-questions/[id]/route";
import { GET as UNKNOWN } from "@/app/api/admin/chat/unknown-questions/route";
import { POST as FEEDBACK } from "@/app/api/public/chat/feedback/route";
import { POST as ASK } from "@/app/api/public/chat/questions/route";
import { GET as START } from "@/app/api/public/chat/start/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, chatDailyCounts, chatTopics, chatUnknownQuestions, harvestSeasons, packages, products, requestLimits, seasons, shops, users } from "@/db/schema";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { inboxInUse } from "@/domain/inbox/views";
import { resetEnvForTests } from "@/lib/env";
import { addCalendarDays } from "@/lib/calendar-date";
import { todayInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/** Staff's own version of the chat's answers (#1206). Made-up shop. */
const directory = mkdtempSync(join(tmpdir(), "metsanilo-chat-staff-answers-"));
const now = "2026-01-01T00:00:00.000Z";
const today = todayInTimezone("Europe/Helsinki");
const tomorrow = addCalendarDays(today, 1);
let database: Database;
let closeDatabase: () => void;
const people = { manager: "MANAGER", colleague: "MANAGER", staff: "STAFF", content: "CONTENT_CREATOR" } as const;
type Person = keyof typeof people;
const cookies = {} as Record<Person, string>;
let visitor = 0;

const useShop = (id: string) => { process.env.SHOP_ID = id; resetEnvForTests(); };
type Handler = (request: Request, extra: { params: Promise<{ key: string; id: string }> }) => Promise<Response>;
async function call(handler: unknown, method: string, who: Person | "", body?: unknown, id = "") {
  const response = await (handler as Handler)(new Request("http://localhost/api/admin/chat", {
    method, headers: { cookie: who ? cookies[who] : "", "content-type": "application/json" }, ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }), { params: Promise.resolve({ key: encodeURIComponent(id), id }) });
  return { status: response.status, body: await response.json() };
}
const change = (key: string, body: object, who: Person = "manager") => call(PATCH, "PATCH", who, body, key);
const add = (body: object, who: Person = "manager") => call(ADD, "POST", who, { idempotencyKey: crypto.randomUUID(), ...body });
const list = async () => (await call(LIST, "GET", "staff")).body.data.items as Array<{ key: string; kind: string; asked: number; helped: number; notHelped: number; version: number; missing: string[] }>;
const tryIt = async (question: string, locale = "fi") => (await call(TRY, "POST", "staff", { question, locale })).body.data;
async function customer(handler: (request: Request) => Promise<Response>, body: object) {
  const response = await handler(new Request("http://localhost/api/public/chat", { method: "POST", headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json", "x-forwarded-for": `198.51.100.${++visitor % 250}` }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
const ask = async (question: string, locale = "fi") => (await customer(ASK, { locale, question })).body.data;
const texts = (answer: { blocks: { kind: string; text?: string }[] }) => answer.blocks.flatMap(({ text }) => text ?? []);
const GIFT = { questionFi: "Onko teillä lahjakortteja?", questionEn: "Do you have gift cards?", answerFi: "On. Kysy torilla.", answerEn: "Yes. Ask at the market.", words: ["lahjakort*", "gift"], enabled: true };

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHARED_SEASONS_ENFORCED = "true";
  useShop("shop-main");
  resetDatabaseForTests();
  ({ database, close: closeDatabase } = createDatabaseConnection(url));
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, chatEnabled: true, contactPhone: "+358401234567", pickupNameFi: "Tori", pickupNameEn: "Market", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" })));
  const shopId = "shop-main", end = addCalendarDays(today, 20);
  await database.insert(products).values({ id: "mu", shopId, code: "mu", slug: "mu", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: today, availableThrough: end });
  await database.insert(packages).values({ id: "mu-10", shopId, productId: "mu", labelFi: "10 l", labelEn: "10 l", volumeMl: 10_000, priceCents: 4700, isDefault: true });
  await database.insert(seasons).values({ id: "season", shopId, nameFi: "Kesä", nameEn: "Summer", status: "ACTIVE", startDate: today, endDate: end, createdAt: now, updatedAt: now });
  await database.insert(harvestSeasons).values({ id: "harvest", shopId, productId: "mu", sharedSeasonId: "season", nameFi: "Mustikka", nameEn: "Bilberry", startDate: today, endDate: end, status: "ACTIVE", createdAt: now, updatedAt: now });
  await database.insert(availability).values({ id: "day", shopId, productId: "mu", seasonId: "harvest", businessDate: tomorrow, capacityMl: 40_000, reservedMl: 0, updatedAt: now });
  for (const [id, role] of Object.entries(people) as [Person, (typeof people)[Person]][]) cookies[id] = (await provisionAuthenticatedTestUser(database, { id, shopId, role, email: `${id}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  await database.update(users).set({ displayName: "Maija" }).where(eq(users.id, "manager"));
});
beforeEach(async () => {
  useShop("shop-main");
  await database.update(shops).set({ active: true, chatEnabled: true });
  await database.update(packages).set({ priceCents: 4700 });
  for (const table of [chatTopics, chatDailyCounts, chatUnknownQuestions, requestLimits]) await database.delete(table);
  await database.delete(auditEntries);
});
afterAll(() => { closeDatabase(); resetDatabaseForTests(); rmSync(directory, { recursive: true, force: true }); });

describe("who may read and change the answers", () => {
  it("needs a session, inbox.read to read and try, and inbox.manage to change", async () => {
    const requests: [unknown, string, unknown, string, "read" | "manage"][] = [
      [LIST, "GET", undefined, "", "read"], [ONE, "GET", undefined, "price", "read"], [TRY, "POST", { question: "hinta", locale: "fi" }, "", "read"], [UNKNOWN, "GET", undefined, "", "read"],
      [ADD, "POST", { ...GIFT, idempotencyKey: crypto.randomUUID() }, "", "manage"], [PATCH, "PATCH", { expectedVersion: 0, enabled: false }, "price", "manage"],
      [DELETE, "DELETE", { expectedVersion: 1 }, "custom:missing", "manage"], [TEACH, "POST", { action: "IGNORE" }, "missing", "manage"],
    ];
    for (const [handler, method, body, id, right] of requests) {
      expect((await call(handler, method, "", body, id)).status, `${method} ${id}`).toBe(401);
      expect((await call(handler, method, "content", body, id)).status, `${method} ${id}`).toBe(403);
      expect((await call(handler, method, "staff", body, id)).status, `${method} ${id}`).toBe(right === "read" ? 200 : 403);
    }
    expect(await database.$count(chatTopics)).toBe(0);
  });

  it("refuses a wrong form and an answer that does not exist or belongs to another shop", async () => {
    expect((await change("price", { enabled: false })).status).toBe(422);
    expect((await call(PATCH, "PATCH", "manager", "{", "price")).status).toBe(422);
    expect((await change("nothing", { expectedVersion: 0, enabled: false })).status).toBe(404);
    const { key } = (await add(GIFT)).body.data;
    await database.update(chatTopics).set({ shopId: "shop-other" });
    for (const response of [await change(key, { expectedVersion: 1, enabled: false }), await call(ONE, "GET", "staff", undefined, key), await call(DELETE, "DELETE", "manager", { expectedVersion: 1 }, key)]) expect(response.status).toBe(404);
    expect((await ask("Myyttekö lahjakortteja?")).topic).toBeNull();
    expect(await list()).toHaveLength(17);
  });
});

describe("the menu", () => {
  it("counts the kept missed questions of this shop, only for somebody who may teach the bot", async () => {
    const question = (id: string, shopId: string, firstDay: string) => ({ id, shopId, language: "fi" as const, text: id, firstDay, lastAskedAt: `${today}T10:00:00.000Z` });
    await database.insert(chatUnknownQuestions).values([question("koira", "shop-main", today), question("last kept", "shop-main", addCalendarDays(today, -29)), question("too old", "shop-main", addCalendarDays(today, -30)), question("elsewhere", "shop-other", today)]);
    const summary = (botAnswers: boolean) => getAdminNavigationSummary(database, { actor: { id: "manager", role: "MANAGER", shopId: "shop-main" }, shop: { id: "shop-main" } }, { orders: false, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: true, botAnswers });
    expect(await summary(true)).toMatchObject({ unknownQuestionCount: 2 });
    expect(await summary(false)).not.toHaveProperty("unknownQuestionCount");
  });

  it("shows the inbox once the chat is on, before anybody has written", async () => {
    expect(await inboxInUse(database, "shop-main")).toBe(true);
    await database.update(shops).set({ chatEnabled: false }).where(eq(shops.id, "shop-main"));
    // Another shop's chat is still on.
    expect(await inboxInUse(database, "shop-main")).toBe(false);
  });
});

describe("a live answer", () => {
  it("keeps its facts live beside a sentence of the shop", async () => {
    expect((await change("price", { expectedVersion: 0, answerFi: "Kysy isoista eristä.", answerEn: "Ask about large amounts." })).body.data).toMatchObject({ kind: "live", version: 1 });
    await database.update(packages).set({ priceCents: 5100 });
    const answer = await ask("Paljonko mustikka maksaa?");
    expect(answer.blocks[0]).toMatchObject({ kind: "prices", items: [{ sizes: [{ priceCents: 5100 }] }] });
    expect(texts(answer).at(-1)).toBe("Kysy isoista eristä.");
    expect((await call(ONE, "GET", "staff", undefined, "price")).body.data.shown.en[0]).toMatchObject({ kind: "prices", items: [{ sizes: [{ priceCents: 5100 }] }] });
  });

  it("leaves the sentence out where no fact is told", async () => {
    await change("days", { expectedVersion: 0, answerFi: "Tule ajoissa.", answerEn: "Come early." });
    expect(texts(await ask("Onko mustikkaa huomenna?"))).toContain("Tule ajoissa.");
    expect(texts(await ask("Mikä päivä on vapaana?"))).toEqual(["Mitä marjaa haluat?"]);
    await database.update(shops).set({ active: false });
    expect(texts(await ask("Onko mustikkaa huomenna?"))).not.toContain("Tule ajoissa.");
  });

  it("refuses a typed price, one language alone and a changed question", async () => {
    for (const price of ["Mustikka on 47 €.", "Ämpäri 40 euroa", "€47 a bucket", "Vain 47,-", "Mustikka 47 e / 10 l", "47e ämpäri", "4,70 e/l", "EUR 47"]) expect((await change("price", { expectedVersion: 0, answerFi: price, answerEn: "x" })).body.fieldErrors, price).toEqual({ answerFi: expect.stringContaining("Products") });
    expect((await change("price", { expectedVersion: 0, answerFi: "Hei" })).body.fieldErrors).toEqual({ answerEn: expect.stringContaining("English") });
    expect((await change("price", { expectedVersion: 0, questionFi: "Hei" })).status).toBe(422);
    // A delivery fee is not in the shop's data, but a berry's price is.
    expect((await change("delivery", { expectedVersion: 0, answerFi: "Kuljetus 10 €.", answerEn: "Delivery is 10 €." })).status).toBe(200);
    expect((await change("clean", { expectedVersion: 0, answerFi: "Mustikat 47 €.", answerEn: "Clean." })).body.fieldErrors).toEqual({ answerFi: expect.stringContaining("Products") });
  });
});

describe("words that staff add", () => {
  it.each([
    ["hinta", "What do the berries cost?"], ["maks*", "What do the berries cost?"], ["mustikka", "name of a berry"], ["home*", "always goes to a person"], ["ihminen", "always goes to a person"],
    ["mitä hinta", "What do the berries cost?"], ["pizza", "Not about the shop"], ["onko", "already leads to"], ["mikä", "too common"], ["a*", "too short"], ["la*hja", "not a word"], ["lauantai", "too common"], ["keskiviikoksi", "too common"], ["keskiviikolle", "too common"],
  ])("refuses %s", async (word, why) => {
    expect((await add({ ...GIFT, words: [word] })).body.fieldErrors).toEqual({ words: expect.stringContaining(why) });
  });

  it("asks which one is meant when a fact of the shop fits too, and never hides it", async () => {
    const { key } = (await add(GIFT)).body.data;
    expect((await ask("Onko teillä lahjakortteja?")).topic).toBe(key);
    // "Paljonko" is only a general word.
    expect((await ask("Paljonko lahjakortti maksaa?")).topic).toBe(key);
    expect((await ask("Lahjakortin hinta?")).next.map(({ topic }: { topic: string }) => topic)).toEqual([key, "price"]);
    // The berry stays with the choice.
    expect((await ask("Mustikan hinta lahjakortilla?")).next.map(({ topic, productId }: { topic: string; productId?: string }) => [topic, productId])).toEqual([[key, "mu"], ["price", "mu"]]);
    expect((await ask("Paljonko mustikka maksaa lahjakortilla?")).next.map(({ topic }: { topic: string }) => topic)).toEqual([key, "price"]);
    expect((await ask("Onko mustikkaa lahjakortilla?")).next.map(({ topic }: { topic: string }) => topic)).toEqual([key, "days"]);
    // A berry that is only named does not make it a question about the berry.
    expect((await ask("Lahjakortti mustikoihin")).topic).toBe(key);
    for (const person of ["Lahjakortti oli homeessa", "Haluan puhua ihmiselle lahjakortista", "Can I talk to a person about a gift?"]) expect(await ask(person), person).toMatchObject({ topic: null, staff: true, next: [] });
    expect((await add({ ...GIFT, words: ["lahjakortti"] })).body.fieldErrors).toEqual({ words: expect.stringContaining("Do you have gift cards?") });
  });

  it("can say that a word is not about the shop", async () => {
    expect((await change("off", { expectedVersion: 0, enabled: false })).status).toBe(422);
    expect((await change("off", { expectedVersion: 0, words: ["Autokoulu*"] })).body.data.words).toEqual(["autokoulu*"]);
    expect(texts(await ask("Onko teillä autokoulua?"))[0]).toContain("ei liity");
    expect(await database.$count(chatUnknownQuestions)).toBe(0);
    // It never hides an answer that the shop has.
    for (const [question, topic] of [["Onko vapaita päiviä, tulen autokoulusta", "days"], ["Mikä on puhelinnumeronne, olen autokoulussa", "contact"], ["Mustikan hinta autokoululle", "price"], ["Peruisin varauksen, autokoulu alkaa", "change"]]) expect((await ask(question)).topic, question).toBe(topic);
  });

  it("does not take one fact in place of another", async () => {
    await change("price", { expectedVersion: 0, words: ["alennus*"] });
    expect((await ask("Onko alennusta?")).topic).toBe("price");
    expect((await ask("Onko alennusta ja mikä päivä on vapaana?")).next.map(({ topic }: { topic: string }) => topic)).toEqual(["price", "days"]);
  });

  it("changes nothing in a question whose own answer is turned off", async () => {
    const { key } = (await add(GIFT)).body.data;
    await change(key, { expectedVersion: 1, enabled: false });
    expect((await ask("Onko mustikkaa huomenna lahjakortilla?"))).toMatchObject({ topic: "days", blocks: [{}, { kind: "days", productId: "mu", items: [{ date: tomorrow }] }] });
    expect((await ask("Mustikan hinta lahjakortilla?")).blocks[0].items).toHaveLength(1);
    expect(await ask("Onko teillä lahjakortteja?")).toMatchObject({ topic: null, staff: true });
  });
});

describe("an answer of the shop's own", () => {
  it("needs both languages while it is on, and waits unfinished while it is off", async () => {
    for (const [field, value] of Object.entries({ questionFi: "", questionEn: "", answerFi: "", answerEn: "" })) expect(Object.keys((await add({ ...GIFT, [field]: value })).body.fieldErrors)).toEqual([field]);
    const draft = (await add({ ...GIFT, answerEn: "", enabled: false })).body.data;
    expect(draft).toMatchObject({ missing: ["en"], enabled: false, version: 1 });
    expect((await change(draft.key, { expectedVersion: 1, enabled: true })).body.fieldErrors).toEqual({ answerEn: expect.stringContaining("English") });
    expect((await change(draft.key, { expectedVersion: 1, enabled: true, answerEn: "Yes." })).body.data).toMatchObject({ missing: [], enabled: true });
    expect((await change(draft.key, { expectedVersion: 2, answerFi: "" })).status).toBe(422);
  });

  it("is made once when the same form is sent twice", async () => {
    const form = { ...GIFT, idempotencyKey: crypto.randomUUID() };
    expect([(await add(form)).status, (await add(form)).status]).toEqual([201, 201]);
    expect((await add({ ...form, answerFi: "Ei." })).body.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await database.$count(chatTopics)).toBe(1);
  });

  it("is counted only while it exists, and is gone after Delete", async () => {
    const { key } = (await add(GIFT)).body.data;
    expect((await customer(ASK, { locale: "en", topic: key })).body.data.blocks).toEqual([{ kind: "text", text: "Yes. Ask at the market." }]);
    expect((await customer(FEEDBACK, { locale: "en", topic: key, helped: true })).status).toBe(200);
    expect((await list()).find((item) => item.key === key)).toMatchObject({ asked: 1, helped: 1, notHelped: 0 });
    expect((await call(DELETE, "DELETE", "manager", { expectedVersion: 2 }, key)).body.code).toBe("STALE_VERSION");
    expect((await call(DELETE, "DELETE", "manager", { expectedVersion: 1 }, key)).status).toBe(200);
    expect((await customer(FEEDBACK, { locale: "en", topic: key, helped: true })).status).toBe(422);
    expect((await customer(ASK, { locale: "en", topic: key })).body.data).toMatchObject({ topic: null, staff: true });
    expect((await database.select().from(chatDailyCounts)).map(({ topic, asked }) => [topic, asked]).sort()).toEqual([[key, 1], ["none", 1]].sort());
  });
});

describe("a turned-off answer", () => {
  it("offers a person, has no button, is counted and is not a missed question", async () => {
    await change("delivery", { expectedVersion: 0, enabled: false });
    const answer = await ask("Tuotteko marjat kotiin?");
    expect(answer).toMatchObject({ topic: null, staff: true, askHelped: false });
    expect(JSON.stringify(await ask("Paljonko marjat maksavat?"))).not.toContain('"topic":"delivery"');
    const start = await (await START(new Request("http://localhost/api/public/chat/start?locale=fi"))).json();
    expect(start.data.questions.map(({ topic }: { topic: string }) => topic)).toEqual(["now", "price", "days", "pickup", "pay"]);
    expect((await list()).find(({ key }) => key === "delivery")).toMatchObject({ asked: 1, enabled: false });
    expect(await database.$count(chatUnknownQuestions)).toBe(0);
    // "toimituksen hinta" fits two answers, and only one is left.
    expect((await ask("toimituksen hinta")).topic).toBe("price");
  });
});

describe("two people and one answer", () => {
  it("tells the second one who changed what, also on the first change and after the original text is back", async () => {
    const text = { answerFi: "Kyllä.", answerEn: "Yes." };
    expect((await change("clean", { expectedVersion: 0, ...text })).status).toBe(200);
    const refused = await change("clean", { expectedVersion: 0, enabled: false }, "colleague");
    expect(refused).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["answerFi", "answerEn"], updatedBy: "Maija" } } });
    await change("clean", { expectedVersion: 1, words: ["säilyvyys"] });
    const back = await change("clean", { expectedVersion: 2, original: true });
    expect(back.body.data).toMatchObject({ changed: false, version: 3, words: ["säilyvyys"], answer: { en: expect.stringContaining("cleaned and checked by hand") } });
    expect((await change("clean", { expectedVersion: 1, answerFi: "Ei.", answerEn: "No." }, "colleague")).status).toBe(409);
    expect((await database.select().from(auditEntries)).every(({ actor, detailsJson }) => actor === "manager" && !detailsJson.includes("Kyllä."))).toBe(true);
  });

  it("lets only one of two first changes at the same moment through", async () => {
    const results = await Promise.all([change("origin", { expectedVersion: 0, enabled: false }), change("origin", { expectedVersion: 0, words: ["kylmäketju"] }, "colleague")]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await database.select().from(chatTopics))[0].version).toBe(1);
  });
});

describe("Try a question", () => {
  it("answers as the chat does, with the chat on or off, and leaves no trace", async () => {
    await change("delivery", { expectedVersion: 0, enabled: false });
    await database.delete(auditEntries);
    for (const chatEnabled of [true, false]) {
      await database.update(shops).set({ chatEnabled });
      expect(await tryIt("Paljonko mustikka maksaa?")).toMatchObject({ kind: "topic", key: "price", name: "What do the berries cost?", found: ["paljonko", "maksaa"], turnedOff: false });
      expect(await tryIt("Do you deliver?", "en")).toMatchObject({ key: "delivery", turnedOff: true, answer: { topic: null, staff: true } });
      expect(await tryIt("Teettekö kakkuja")).toMatchObject({ kind: "none", key: null });
      expect(await tryIt("Marjat olivat homeessa")).toMatchObject({ kind: "careful", key: null });
    }
    for (const table of [chatDailyCounts, chatUnknownQuestions, auditEntries]) expect(await database.$count(table)).toBe(0);
  });
});

describe("a question the chat did not understand", () => {
  const missed = async () => (await call(UNKNOWN, "GET", "staff")).body.data.items as Array<{ id: string; text: string; count: number; words: string[] }>;

  it("teaches a word to an answer, says where the question leads now, and is deleted", async () => {
    await ask("Säilyykö marjat jääkaapissa");
    const [question] = await missed();
    expect(question).toMatchObject({ count: 1, words: ["jääkaapissa"] });
    expect((await call(TEACH, "POST", "manager", { action: "TEACH", key: "clean", words: ["hinta"] }, question.id)).status).toBe(422);
    expect(await missed()).toHaveLength(1);
    // The word does not find this question, and staff are told.
    expect((await call(TEACH, "POST", "manager", { action: "TEACH", key: "clean", words: ["pakkanen"] }, question.id)).body.data).toEqual({ reached: null, taught: false });
    await ask("Säilyykö marjat jääkaapissa");
    const [again] = await missed();
    expect((await call(TEACH, "POST", "manager", { action: "TEACH", key: "clean", words: ["jääkaap*"] }, again.id)).body.data).toEqual({ reached: "Are the berries cleaned?", taught: true });
    expect((await ask("Säilyykö marjat jääkaapissa")).topic).toBe("clean");
    expect(await missed()).toEqual([]);
    expect((await call(TEACH, "POST", "colleague", { action: "IGNORE" }, again.id)).status).toBe(404);
    expect(JSON.stringify(await database.select().from(auditEntries))).not.toContain("jääkaapissa");
  });

  it("goes with a new answer, or when it is ignored, and is not shown after 30 days", async () => {
    await ask("Myyttekö lahjakortteja?");
    const [question] = await missed();
    expect((await add({ ...GIFT, answerEn: "", unknownQuestionId: question.id })).status).toBe(422);
    expect(await missed()).toHaveLength(1);
    expect((await add({ ...GIFT, unknownQuestionId: question.id })).status).toBe(201);
    expect(await missed()).toEqual([]);
    const row = (id: string, firstDay: string) => ({ id, shopId: "shop-main", language: "fi" as const, text: id, firstDay, lastAskedAt: now });
    await database.insert(chatUnknownQuestions).values([row("vanha", addCalendarDays(today, -30)), row("uusi", addCalendarDays(today, -29)), { ...row("muu", today), shopId: "shop-other" }]);
    expect((await missed()).map(({ id }) => id)).toEqual(["uusi"]);
    expect((await call(TEACH, "POST", "manager", { action: "IGNORE" }, "uusi")).status).toBe(200);
    expect((await call(TEACH, "POST", "manager", { action: "IGNORE" }, "muu")).status).toBe(404);
  });
});
