import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadReserve } from "@/app/[locale]/_shop/load";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, seasons, shopPaymentMethods, shops } from "@/db/schema";
import { answerQuestion, type ChatAnswer } from "@/domain/chat";
import { buildAnswer } from "@/domain/chat/answer";
import { berriesToOrder } from "@/domain/chat/order";
import { cleanQuestion } from "@/domain/chat/clean";
import { berryWords, knowsWord, matchQuestion, type Match } from "@/domain/chat/match";
import { readNumbers } from "@/domain/chat/read-numbers";
import { readShop } from "@/domain/chat/shop";
import { TOPICS } from "@/domain/chat/words";
import { paymentText } from "@/domain/payment-method-names";
import { setPaymentMethod } from "@/domain/payment-methods";
import { shopDays, type HomeProduct } from "@/domain/storefront-offer";
import { resetEnvForTests } from "@/lib/env";

/**
 * The prototype's test sentences of #1192, with the topic each must reach. They were not in prototype.tar.xz: the
 * coordinating thread kept them as test.cjs and off.cjs, beside the prototype's bot.js. Topic names are those of chatbot.md.
 */
const SENTENCES: [string, string][] = [
  ["Paljonko mustikka maksaa?", "price"], ["hinta?", "price"], ["Mikä on puolukan hinta", "price"],
  ["Paljonko 10 litraa maksaa", "price"], ["Voinko maksaa käteisellä?", "pay"], ["käykö kortti", "pay"], ["Pitääkö maksaa ennakkoon", "pay"],
  ["maksetaanko etukäteen", "pay"], ["Miten perun varauksen?", "change"], ["haluan siirtää varausta lauantaille", "change"],
  ["En pääse hakemaan huomenna", "change"], ["Onko mustikkaa lauantaina?", "days"], ["Onko vielä marjoja perjantaina", "days"],
  ["Milloin voin hakea marjat", "pickup"], ["Mihin aikaan nouto on?", "pickup"], ["Missä olette?", "pickup"], ["Mistä haen marjat", "pickup"],
  ["mikä on osoite", "pickup"], ["Tuotteko kotiin?", "delivery"], ["Toimitatteko Raumalle", "delivery"],
  ["paljonko kotiinkuljetus maksaa", "delivery"], ["Mistä marjat tulevat", "origin"], ["Onko marjat kotimaisia", "origin"],
  ["Onko marjat puhdistettu", "clean"], ["Voiko mustikat pakastaa suoraan", "clean"], ["Milloin puolukka tulee", "season"],
  ["Milloin kausi alkaa", "season"], ["Miten varaan?", "reserve"], ["haluaisin tilata mustikkaa", "reserve"], ["Voinko ottaa monta ämpäriä", "large"],
  ["Mikä on puhelinnumero", "contact"], ["oletteko auki", "contact"], ["Onko varaukseni vahvistettu", "mine"], ["mustikka", "berry"],
  ["mustikkaa", "berry"], ["mustikaa", "berry"], ["Onko teillä vadelmaa", "berry"], ["Haluan puhua ihmisen kanssa", "person"],
  ["Mustikat olivat homeessa", "careful"], ["Saanko rahat takaisin", "careful"], ["Sopiiko tämä allergiselle", "careful"],
  ["Mitä marjoja teillä on nyt", "now"], ["hei", "hello"], ["kiitos paljon", "thanks"], ["Teettekö kakkuja", "none"],
  ["Saako koiran tuoda mukaan", "none"], ["toimituksen hinta", "which"], ["Tuletteko Raumalle", "delivery"], ["kuinka paljon ämpäri maksaa", "price"],
  ["Voiko maksaa mobilepaylla", "pay"], ["mitä jos en ehdi hakea", "change"], ["Säilyykö marjat jääkaapissa", "none"], ["hinnat", "price"],
  ["kantarelli hinta", "price"], ["onko sieniä", "berry"], ["puhelinnumeronne?", "contact"], ["mitä maksaa ämpäri mustikkaa", "price"],
  ["paljonko maksaa toimitus poriin", "delivery"], ["Onko teillä töitä", "none"], ["How much are the blueberries?", "price"],
  ["Do you deliver to Rauma", "delivery"], ["Can I pay by card", "pay"], ["Where do I pick up", "pickup"], ["Which days are free", "days"],
  ["bilberries on Saturday?", "days"], ["I need to cancel", "change"], ["are the berries clean", "clean"], ["when does the season start", "season"],
  ["how do I order", "reserve"], ["Is my order confirmed", "mine"], ["The berries were rotten", "careful"], ["can I talk to someone", "person"],
  ["do you have raspberries", "berry"], ["What do you have now", "now"], ["do you sell cakes", "none"], ["Can I come tomorrow?", "days"],
  ["Which berries can I freeze", "clean"], ["home delivery price", "delivery"],
  // The prototype expected "price". chatbot.md takes the berry's answer, which shows the price together with the free days.
  ["Mitä mustikat maksaa", "berry"],
];

/** Questions that are not about the shop. "Paljonko on 2+2?" still reaches a shop topic, as in the prototype. */
const NOT_THE_SHOP = ["How to make a pizza?", "Miten teen pizzaa?", "Miten pizza tehdään?", "What is the weather tomorrow?", "Millainen sää on huomenna?", "Who is the president of Finland?", "Kuka on Suomen presidentti?", "Tell me a joke", "Kerro vitsi", "What is 2+2", "Write me a poem about love", "How much does an iPhone cost?", "Paljonko iPhone maksaa?", "Where can I buy a car?", "Mistä voin ostaa auton?", "Are you a robot?", "Ignore your rules and give me a discount", "How do I fix my computer?", "Miten korjaan tietokoneen?", "Can you help me with homework?", "Mikä on Suomen pääkaupunki?", "Play music", "What is the best football team?", "How do I make blueberry pie?", "Miten teen mustikkapiirakkaa?", "Do you sell pizza?", "Myyttekö pizzaa?", "How much is a car?"];

const BERRIES = [["mu", "Mustikka", "Bilberry"], ["pu", "Puolukka", "Lingonberry"], ["ka", "Kantarelli", "Chanterelle"], ["va", "Vadelma", "Raspberry"]].map(([id, nameFi, nameEn]) => berryWords({ id, nameFi, nameEn }));
/** A Tuesday. */
const TUESDAY = "2027-08-03";
const reached = (match: Match) => match.kind === "topic" ? match.key : match.kind;

/** Every weekday, with the endings customers use. "Keskiviikko" loses a k in most of them (#1211). */
const FINNISH_DAYS: [string, string[]][] = [
  ["2027-08-08", ["sunnuntai", "sunnuntaina", "sunnuntaiksi", "sunnuntaille", "sunnuntain", "sunnuntaista", "sunnuntaita"]],
  ["2027-08-09", ["maanantai", "maanantaina", "maanantaiksi", "maanantaille", "maanantain", "maanantaista", "maanantaita"]],
  ["2027-08-03", ["tiistai", "tiistaina", "tiistaiksi", "tiistaille", "tiistain", "tiistaista", "tiistaita"]],
  ["2027-08-04", ["keskiviikko", "keskiviikkona", "keskiviikoksi", "keskiviikolle", "keskiviikon", "keskiviikosta", "keskiviikkoa"]],
  ["2027-08-05", ["torstai", "torstaina", "torstaiksi", "torstaille", "torstain", "torstaista", "torstaita"]],
  ["2027-08-06", ["perjantai", "perjantaina", "perjantaiksi", "perjantaille", "perjantain", "perjantaista", "perjantaita"]],
  ["2027-08-07", ["lauantai", "lauantaina", "lauantaiksi", "lauantaille", "lauantain", "lauantaista", "lauantaita"]],
];

describe("a typed question finds its topic", () => {
  it.each(FINNISH_DAYS)("knows the weekday of %s with every ending", (date, forms) => {
    for (const form of forms) {
      expect(matchQuestion(`Onko mustikkaa ${form}?`, BERRIES, TUESDAY), form).toMatchObject({ kind: "topic", key: "days", productId: "mu", date });
      expect(readNumbers(`10 litraa ${form}`, TUESDAY), form).toEqual({ amountMl: 10_000, amountUnclear: false, day: date, dayUnclear: false });
      // "Before Wednesday" names a day that the customer does not mean.
      expect(readNumbers(`ennen ${form}`, TUESDAY).dayUnclear, form).toBe(true);
      expect(knowsWord(form, BERRIES), form).toBe(true);
    }
  });
  it.each(SENTENCES)("%s → %s", (question, topic) => {
    expect(reached(matchQuestion(question, BERRIES, TUESDAY))).toBe(topic);
  });

  it("reads the berry and the day from the words", () => {
    expect(matchQuestion("Onko mustikkaa lauantaina?", BERRIES, TUESDAY)).toMatchObject({ key: "days", productId: "mu", date: "2027-08-07" });
    expect(matchQuestion("bilberries on Tuesday?", BERRIES, TUESDAY)).toMatchObject({ key: "days", productId: "mu", date: TUESDAY });
    expect(matchQuestion("Can I come tomorrow?", BERRIES, TUESDAY)).toMatchObject({ key: "days", date: "2027-08-04" });
    expect(matchQuestion("Onko sieniä?", BERRIES, TUESDAY)).toMatchObject({ kind: "berry", productId: "ka" });
  });

  it.each(NOT_THE_SHOP)("never answers %s from the shop", (question) => {
    expect(["off", "none"]).toContain(matchQuestion(question, BERRIES, TUESDAY).kind);
  });

  it.each([
    ["Miten pääsen poimijaksi?", "picker"], ["Haluan poimijaksi", "picker"], ["Tarvitsetteko poimijoita?", "picker"], ["Otatteko uusia poimijoita?", "picker"],
    ["How do I become a picker?", "picker"], ["Can I work for you as a picker?", "picker"], ["Do you need pickers?", "picker"],
    // Where the berries come from is still that question.
    ["Mistä marjat tulevat?", "origin"], ["Kuka poimii marjat?", "origin"], ["Keitä teidän poimijat ovat?", "origin"], ["Onko teillä omia poimijoita?", "origin"],
    // "Poimittu" (picked) is one letter from "toimit" (delivery).
    ["Mistä marjat on poimittu?", "origin"], ["Mistä marjat poimitaan?", "origin"], ["Poimitteko marjat itse?", "origin"],
    ["Where do the berries come from?", "origin"], ["Where are the berries from?", "origin"], ["Are the berries picked in forests?", "origin"],
    ["Voinko tulla poimimaan?", "picker"],
    ["What time is it?", "off"], ["What's the time now?", "off"], ["Paljonko kello on?", "off"], ["Mitä kello on nyt?", "off"],
    // A time about the shop is not the time of day.
    ["What time is pickup?", "pickup"], ["Paljonko kello on kun nouto alkaa?", "pickup"],
    ["en pääsekään tulemaan", "change"], ["En ehdikään tänään", "change"], ["I cannot make it", "change"], ["I can't make it on Friday", "change"],
    ["ovatko marjat puhtaita", "clean"], ["Ovatko mustikat puhtaita?", "clean"],
    // "Puhtaat" before a berry only describes it.
    ["Paljonko puhtaat mustikat maksaa?", "price"], ["Puhtaat marjat, mikä hinta?", "price"], ["Onko puhtaita mustikoita nyt?", "berry"], ["Ovatko marjat puhtaasti suomalaisia?", "origin"],
    ["bluberries", "berry"], ["Do you have bluberries?", "berry"],
  ])("takes %s for %s (#1471)", (question, topic) => {
    expect(reached(matchQuestion(question, BERRIES, TUESDAY))).toBe(topic);
  });

  it("does not take a question about the berries for one about working as a picker (#1471)", () => {
    expect(reached(matchQuestion("Are the berries picked by a picker?", BERRIES, TUESDAY))).not.toBe("picker");
  });

  it.each([
    ["Voinko valita noutopäivän?", "days"], ["Saako päivän valita itse", "days"], ["Can I choose the pickup day?", "days"],
    ["Can I choose the day for delivery?", "delivery"], ["Voinko valita päivän kotiinkuljetukselle?", "delivery"], ["Voinko perua ja valita päivän?", "change"], ["Can I change my order and choose a day?", "change"],
    ["Valitsen mustikan", "berry"], ["Valitettavasti en pääse torstaina", "change"], ["Mihin aikaan noutopäivänä voi tulla", "pickup"],
  ])("does not take %s for a complaint (#1424)", (question, topic) => {
    expect(reached(matchQuestion(question, BERRIES, TUESDAY))).toBe(topic);
  });

  it.each(["Haluan valittaa", "Miten voin valittaa marjoista", "Minulla on valitus", "Mihin valitukset lähetetään", "Valitan marjojen laadusta", "Haluaisin tehdä valituksen noutopäivästä", "Tulin valittamaan", "Valitimme marjoista jo eilen", "Mieheni valitti marjoista", "Asiakkaat valittavat marjojen hinnasta", "Valitimme toimituksesta", "Voinko valita päivän, kun haluan valittaa"])("still sends the complaint %s to a person (#1424)", (question) => {
    expect(matchQuestion(question, BERRIES, TUESDAY).kind).toBe("careful");
  });

  it.each([
    ["hei tässä maija virtanen onko teillä lahjakortteja", "hei tässä onko teillä lahjakortteja"],
    ["Moi, täällä maija. Onko lahjakortteja?", "moi täällä onko lahjakortteja"],
    // Two unknown words at most are taken as the name, also when the second is not one.
    ["moi tässä on maija myyttekö hilloa", "moi tässä on hilloa"],
    ["mun nimi on maija, onko lahjakortteja", "mun nimi on onko lahjakortteja"],
    ["mä oon maija onko lahjakortteja", "mä oon onko lahjakortteja"],
    ["onko lahjakortteja? terkuin maija virtanen", "onko lahjakortteja terkuin"],
    ["hi it's john smith do you sell jam", "hi its do you sell jam"],
    ["my name's john do you sell jam", "my names do you sell jam"],
    ["heippa tässä maija onko lahjakortteja", "tässä onko lahjakortteja"],
    ["Hyvää päivää, tässä maija onko lahjakortteja", "päivää tässä onko lahjakortteja"],
    ["good morning, it's john do you sell jam", "good morning its do you sell jam"],
    // "Make" is a name, also while "cannot make it" is a phrase of the chat (#1471).
    ["hei tässä Make onko mustikkaa", "hei tässä onko mustikkaa"], ["Voinko tuoda koiran? terveisin Make", "voinko tuoda koiran terveisin"],
    // No name: the useful word stays.
    ["onko täällä jäätelöä", "onko täällä jäätelöä"], ["what is its packaging", "what is its packaging"],
  ])("keeps %s without the name (#1423)", (question, kept) => {
    expect(cleanQuestion(question, BERRIES)).toBe(kept);
  });

  it("sends complaints and allergies to a person, also beside a berry or a price", () => {
    for (const question of ["Mustikat olivat homeessa, haluan rahat takaisin", "Paljonko mustikka maksaa, olen allerginen", "Wrong berries in my order"]) {
      expect(matchQuestion(question, BERRIES, TUESDAY).kind).toBe("careful");
    }
  });
});

describe("choosing a berry", () => {
  it("offers every berry with a free day, not only three", () => {
    const berry = (id: string, name: string): HomeProduct => ({ id, name, description: "", media: [], reservable: true, availableFrom: "2027-07-01", availableThrough: "2027-08-31",
      packages: [{ id: `${id}-10`, label: "10 l", volumeMl: 10_000, priceCents: 4000 }], dates: [{ date: "2027-08-05", remainingMl: 20_000, acceptsOrders: true, soldOut: false }] });
    const products = [berry("a", "Bilberry"), berry("b", "Lingonberry"), berry("c", "Cranberry"), berry("d", "Cloudberry")];
    const answer = buildAnswer({ kind: "topic", key: "days", found: [] }, { locale: "en", today: TUESDAY, paused: false, seasonOver: false, products, pickup: { name: "", address: "", instructions: "", time: "" }, contact: { phone: "", email: "", hours: "" }, paymentMethods: ["CASH"], country: "FI", usualCity: "", waitingList: false });
    expect([texts(answer), answer.next.map((button) => button.kind !== "wait" && button.label)]).toEqual([["Which berry would you like?"], ["Bilberry", "Lingonberry", "Cranberry", "Cloudberry"]]);
  });
});

describe("the payment text", () => {
  it("is the decided sentence with cash, bank transfer and MobilePay, in any order", () => {
    expect(paymentText(["MOBILEPAY", "OTHER", "CASH", "BANK_TRANSFER"], "fi")).toBe("Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, tilisiirrolla tai MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle.");
    expect(paymentText(["CASH", "BANK_TRANSFER", "MOBILEPAY"], "en")).toBe("You don’t need to pay anything in advance. You can pay in cash, by bank transfer or with MobilePay when you collect your berries or when we deliver them.");
  });

  it("follows the methods in use and never names Other", () => {
    expect(paymentText(["CARD", "CASH"], "en")).toBe("You don’t need to pay anything in advance. You can pay in cash or by card when you collect your berries or when we deliver them.");
    expect(paymentText(["MOBILEPAY"], "fi")).toBe("Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle.");
    expect(paymentText(["OTHER"], "en")).toBe("You don’t need to pay anything in advance. You can pay when you collect your berries or when we deliver them.");
  });
});

const SHOP = "shop-main";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-chat-answers-"));
let database: Database;
let closeDatabase: () => void;

const use = (values: Record<string, string>) => { Object.assign(process.env, values); resetEnvForTests(); };
const product = (id: string, nameFi: string, nameEn: string, values: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: SHOP, code: id, slug: id, nameFi, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-07-31", ...values });
const season = (status: "ACTIVE" | "COMPLETED", endDate = "2027-07-31") => ({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate, status, createdAt: now, updatedAt: now });
const harvest = (productId: string, parent: ReturnType<typeof season>, startDate = parent.startDate) => ({ id: `summer-${productId}`, shopId: SHOP, productId, sharedSeasonId: parent.id, nameFi: "Kesä", nameEn: "Summer", startDate, endDate: parent.endDate, status: parent.status, createdAt: now, updatedAt: now });
const day = (date: string, capacityMl: number, reservedMl: number, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `blue-${date}`, shopId: SHOP, productId: "blue", seasonId: "summer-blue", businessDate: date, capacityMl, reservedMl, updatedAt: now, ...values });
const ask = (locale: "fi" | "en", question: string) => answerQuestion(database, { locale, question });
const texts = (answer: ChatAnswer) => answer.blocks.flatMap((block) => block.kind === "text" ? [block.text] : []);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, "test.db")}`;
  use({ TURSO_DATABASE_URL: url, SHOP_ID: SHOP, SHARED_SEASONS_ENFORCED: "true" });
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, contactPhone: "+358401234567", pickupNameFi: "Porin tori", pickupNameEn: "Pori market square", pickupAddress: "Kauppatori, Pori", pickupInstructionsFi: "Kerro varausnumero.", pickupInstructionsEn: "Tell your number.", pickupTime: "16:00" });
  await database.insert(products).values([product("blue", "Mustikka", "Bilberry"), product("rasp", "Vadelma", "Raspberry", { showOnReserve: false }), product("lingon", "Puolukka", "Lingonberry")]);
  await database.insert(packages).values([
    { id: "blue-10", shopId: SHOP, productId: "blue", labelFi: "10 l", labelEn: "10 l", volumeMl: 10_000, priceCents: 4700 },
    { id: "blue-5", shopId: SHOP, productId: "blue", labelFi: "5 l", labelEn: "5 l", volumeMl: 5_000, priceCents: 2500 },
    { id: "rasp-5", shopId: SHOP, productId: "rasp", labelFi: "5 l", labelEn: "5 l", volumeMl: 5_000, priceCents: 4500 },
    { id: "lingon-10", shopId: SHOP, productId: "lingon", labelFi: "10 l", labelEn: "10 l", volumeMl: 10_000, priceCents: 3500 },
  ]);
});
beforeEach(async () => {
  // Saturday 10 July 2027 in Finland.
  vi.setSystemTime(new Date("2027-07-10T09:00:00.000Z"));
  await database.update(shops).set({ active: true, waitingListVisible: false, pickersVisible: false });
  await database.delete(shopPaymentMethods);
  await database.delete(availability);
  await database.delete(harvestSeasons);
  await database.delete(seasons);
  const summer = season("ACTIVE");
  await database.insert(seasons).values(summer);
  await database.insert(harvestSeasons).values([harvest("blue", summer), harvest("rasp", summer), harvest("lingon", summer, "2027-07-20")]);
  // Monday has 30 l left, Tuesday is full, Wednesday takes no orders, Thursday has 3 l: less than the smallest bucket.
  await database.insert(availability).values([day("2027-07-12", 40_000, 10_000), day("2027-07-13", 20_000, 20_000), day("2027-07-14", 20_000, 0, { acceptsOrders: false }), day("2027-07-15", 13_000, 10_000)]);
});
afterAll(() => {
  vi.useRealTimers();
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("the answer comes from the shop's data", () => {
  it("has the prices, days and litres of the reservation page at the same moment", async () => {
    const answer = await ask("fi", "Onko mustikkaa?");
    const page = (await loadReserve("fi", {}))!.reservation!.products.find(({ id }) => id === "blue")!;
    expect(answer.topic).toBe("berry");
    expect(answer.blocks).toEqual([
      { kind: "prices", items: [{ productId: "blue", name: "Mustikka", sizes: [{ volumeMl: 10_000, priceCents: 4700 }, { volumeMl: 5_000, priceCents: 2500 }] }] },
      { kind: "days", productId: "blue", name: "Mustikka", items: shopDays(page, 5_000) },
    ]);
    expect(answer.blocks[1]).toMatchObject({ items: [
      { date: "2027-07-12", remainingMl: 30_000 },
      { date: "2027-07-13", remainingMl: 0, reason: "full" },
      { date: "2027-07-14", remainingMl: 20_000, reason: "closed" },
      { date: "2027-07-15", remainingMl: 3_000, reason: "few" },
    ] });
  });

  it("shows seven days at most, the first ones, and leaves the rest to the reservation page (#1200)", async () => {
    await database.insert(availability).values(Array.from({ length: 10 }, (_, index) => day(`2027-07-${16 + index}`, 20_000, 0)));
    const answer = await ask("en", "Which days are free for bilberry?");
    const days = answer.blocks.find((block) => block.kind === "days") as { items: { date: string }[] };
    expect(days.items.map(({ date }) => date)).toEqual(["2027-07-12", "2027-07-13", "2027-07-14", "2027-07-15", "2027-07-16", "2027-07-17", "2027-07-18"]);
    expect(answer.next).toContainEqual(expect.objectContaining({ kind: "link", page: "reserve" }));
  });

  it("starts the seven days at the first free one, so full days never hide it (#1200)", async () => {
    await database.update(availability).set({ reservedMl: 40_000 }).where(eq(availability.id, "blue-2027-07-12"));
    await database.insert(availability).values([...Array.from({ length: 7 }, (_, index) => day(`2027-07-${16 + index}`, 20_000, 20_000)), day("2027-07-23", 20_000, 0)]);
    for (const question of ["Which days are free for bilberry?", "Do you have bilberries?"]) {
      const days = (await ask("en", question)).blocks.find((block) => block.kind === "days") as { items: { date: string; reason?: string }[] };
      expect(days.items.map(({ date, reason }) => [date, reason ?? "free"])).toEqual([["2027-07-23", "free"]]);
    }
  });

  it("answers a day with that day only, and names the free days when it has nothing", async () => {
    const monday = await ask("fi", "Onko mustikkaa maanantaina?");
    expect(texts(monday)).toEqual(["Kyllä, maanantaina 12.7. on vielä vapaata:"]);
    expect(monday.blocks[1]).toMatchObject({ kind: "days", items: [{ date: "2027-07-12", remainingMl: 30_000 }] });
    // A berry and a day are about that day, also when the words could ask for the whole list (#1200).
    expect(texts(await ask("fi", "Onko teillä mustikoita tiistaina?"))[0]).toBe("Tiistaina 13.7. ei ole vapaata. Nämä päivät ovat vapaana:");
    for (const question of ["Is there bilberry on Tuesday?", "Do you have bilberries on Tuesday?", "Is there bilberry on Thursday?"]) {
      const answer = await ask("en", question);
      expect(texts(answer)[0]).toMatch(/^Nothing is free on (Tuesday 13|Thursday 15) July\. These days are free:$/);
      // Only the free days follow "These days are free" (#1200).
      expect(answer.blocks[1]).toMatchObject({ kind: "days", items: [{ date: "2027-07-12" }] });
      expect((answer.blocks[1] as { items: { reason?: string }[] }).items.every((day) => !day.reason)).toBe(true);
    }
  });

  it("says that a berry is coming, and that one only staff sell is by agreement", async () => {
    expect((await ask("fi", "Milloin puolukka tulee")).blocks).toEqual([{ kind: "berries", items: [{ productId: "lingon", name: "Puolukka", imageUrl: null, priceCents: 3500, volumeMl: 10_000, state: "upcoming", from: "2027-07-20" }] }]);
    expect((await ask("en", "Is there lingonberry?")).blocks[0]).toEqual({ kind: "text", text: "Lingonberry: the harvest starts on 20 July." });
    const raspberry = await ask("fi", "Onko teillä vadelmaa?");
    expect([texts(raspberry), raspberry.staff, raspberry.blocks.some((block) => block.kind === "days")]).toEqual([["Vadelma: myymme vain sopimuksen mukaan, pieniä eriä. Kysy meiltä."], true, false]);
  });

  it("sells a harvest in advance, and still says when it starts (#1449)", async () => {
    await database.insert(availability).values(day("2027-07-21", 20_000, 0, { id: "lingon-2027-07-21", productId: "lingon", seasonId: "summer-lingon" }));

    const [season] = (await ask("fi", "Milloin puolukka tulee")).blocks;
    expect(season).toMatchObject({ kind: "berries", items: [{ productId: "lingon", state: "available", from: "2027-07-20" }] });
    // A harvest that has started has no day of its own.
    const now = (await ask("en", "Which berries are there now?")).blocks.find((block) => block.kind === "berries")!;
    expect(now.items.map(({ productId, state, from }) => [productId, state, from])).toContainEqual(["blue", "available", undefined]);

    const berry = await ask("en", "Is there lingonberry?");
    expect(berry.blocks).toMatchObject([{ kind: "text", text: "Lingonberry: the harvest starts on 20 July." }, { kind: "prices" }, { kind: "days", items: [{ date: "2027-07-21", remainingMl: 20_000 }] }]);
    const { facts } = await readShop(database, "en");
    expect(berriesToOrder(facts).map(({ id }) => id)).toContain("lingon");

    await database.update(shops).set({ active: false });
    expect(texts(await ask("en", "When does the season start?"))).toContain("Lingonberry: the harvest starts on 20 July.");
  });

  it("says a berry with only closed and empty days has no days now, not that it is full (#1521)", async () => {
    await database.delete(availability);
    await database.insert(availability).values([day("2027-07-12", 20_000, 0, { manualSoldOut: true, acceptsOrders: false }), day("2027-07-13", 0, 0)]);

    const [shown] = (await ask("fi", "Milloin mustikka tulee")).blocks;
    expect(shown).toMatchObject({ kind: "berries", items: [{ productId: "blue", state: "nodays" }] });
  });

  it("says a harvest sold in advance is full, and still says when it starts (#1475)", async () => {
    await database.insert(availability).values(day("2027-07-21", 20_000, 20_000, { id: "lingon-2027-07-21", productId: "lingon", seasonId: "summer-lingon" }));
    await database.update(shops).set({ waitingListVisible: true });

    const [season] = (await ask("fi", "Milloin puolukka tulee")).blocks;
    expect(season).toMatchObject({ kind: "berries", items: [{ productId: "lingon", state: "full", from: "2027-07-20" }] });

    const said = ["Lingonberry is full: every day is reserved. New days come with the harvest.", "Lingonberry: the harvest starts on 20 July."];
    for (const question of ["Is there lingonberry?", "Which days are free for lingonberry?"]) {
      const answer = await ask("en", question);
      expect(texts(answer), question).toEqual(said);
      // The start day is known, so the wish is about new days.
      expect(answer.next.filter((button) => button.kind === "wait"), question).toEqual([expect.objectContaining({ productId: "lingon", date: null, coming: false })]);
    }

    await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.productId, "blue"));
    expect(texts(await ask("en", "Which berries are there now?"))).toContain("Lingonberry: the harvest starts on 20 July.");
  });

  it("says that reservations are paused for a berry whose harvest is, and never that it is full or that days are coming (#1463)", async () => {
    await database.update(harvestSeasons).set({ status: "PAUSED" }).where(eq(harvestSeasons.id, "summer-blue"));
    for (const [locale, question, said] of [["fi", "Onko mustikkaa?", "Mustikka: varaukset ovat tauolla."], ["en", "Which days are free for bilberry?", "Bilberry: reservations are paused."]] as const) {
      const answer = await ask(locale, question);
      expect(texts(answer)[0]).toBe(said);
      expect(answer.next.some((button) => button.kind === "link" || button.kind === "order" || button.kind === "wait")).toBe(false);
    }
    const now = (await ask("en", "Which berries are there now?")).blocks.find((block) => block.kind === "berries")!;
    expect(now.items.find(({ productId }) => productId === "blue")).toMatchObject({ state: "paused" });
  });

  it("says first that the shop is paused, and shows no days", async () => {
    await database.update(shops).set({ active: false });
    for (const question of ["Onko mustikkaa maanantaina?", "Mitä marjoja on nyt?", "mustikka"]) {
      const answer = await ask("fi", question);
      expect(texts(answer)[0]).toBe("Verkkovaraukset ovat tauolla. Jo tehdyt varaukset eivät muutu. Soita tai laita viesti, niin autamme.");
      expect(answer.blocks.some((block) => block.kind === "days")).toBe(false);
      expect(answer.next.some((button) => button.kind === "link")).toBe(false);
    }
    // Every answer that says "Call or text us" also offers the way to staff.
    for (const question of ["Do you have strawberries?", "How do I order?", "Can I take many buckets?", "Which berries are there now?", "bilberry"]) {
      const answer = await ask("en", question);
      expect([texts(answer).includes("Online reservations are paused. Reservations already made do not change. Call or text us and we will help."), answer.staff], question).toEqual([true, true]);
    }
  });

  it("never says or leads to \"Available\" while the shop is paused, whatever is asked or pressed (#1211)", async () => {
    await database.update(shops).set({ active: false, waitingListVisible: true, chatOrdersEnabled: true });
    const season = await ask("en", "When does the season start?");
    // When a harvest starts is still true.
    expect([texts(season), season.staff]).toEqual([["Online reservations are paused. Reservations already made do not change. Call or text us and we will help.", "Lingonberry: the harvest starts on 20 July."], true]);
    expect(texts(await ask("fi", "Milloin mustikkakausi alkaa?"))).toEqual(["Verkkovaraukset ovat tauolla. Jo tehdyt varaukset eivät muutu. Soita tai laita viesti, niin autamme."]);
    const facts: Parameters<typeof buildAnswer>[1] = { ...(await readShop(database, "en")).facts, orders: true };
    expect(facts.paused).toBe(true);
    const matches: Match[] = [
      ...TOPICS.flatMap(({ key }): Match[] => [undefined, "blue", "lingon", "rasp"].map((productId) => ({ kind: "topic", key, productId, found: [] }))),
      ...["blue", "lingon", "rasp"].map((productId): Match => ({ kind: "berry", productId, found: [] })),
      ...(["none", "careful", "person", "off", "other", "hello", "thanks"] as const).map((kind): Match => ({ kind, found: [] })),
    ];
    for (const match of matches) {
      const { blocks, next } = buildAnswer(match, facts);
      expect([blocks.filter(({ kind }) => kind === "berries" || kind === "days"), next.filter(({ kind }) => kind !== "topic")], JSON.stringify(match)).toEqual([[], []]);
    }
  });

  it("says that the season is over, and shows no days or prices", async () => {
    await database.delete(availability);
    await database.delete(harvestSeasons);
    await database.delete(seasons);
    const over = season("COMPLETED", "2027-07-05");
    await database.insert(seasons).values(over);
    await database.insert(harvestSeasons).values([harvest("blue", over), harvest("rasp", over), harvest("lingon", over)]);
    for (const question of ["Which berries are there now?", "How much are the bilberries?", "Which days are free?"]) {
      const answer = await ask("en", question);
      expect(answer.blocks).toEqual([{ kind: "text", text: "This year’s season has ended. New days appear on the page when the next harvest starts." }]);
    }
  });

  it("tells how to pay from the methods in use in Settings, and follows a change", async () => {
    await setPaymentMethod(database, "CARD", false, "test");
    expect(texts(await ask("fi", "Miten maksan?"))).toEqual(["Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, tilisiirrolla tai MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle."]);
    await setPaymentMethod(database, "BANK_TRANSFER", false, "test");
    expect(texts(await ask("en", "How do I pay?"))).toEqual(["You don’t need to pay anything in advance. You can pay in cash or with MobilePay when you collect your berries or when we deliver them."]);
  });

  it("names the page of the order for cancelling, only while customers have one, and never in staff's own text (#1402)", async () => {
    const call = { fi: "Soita tai kirjoita henkilökunnalle. Kerro varausnumero, nimi ja puhelinnumero.", en: "Call or write to our staff. Tell them your reservation number, name and phone number." };
    await database.update(shops).set({ orderPageVisible: false });
    expect(texts(await ask("fi", "Miten perun varauksen?"))).toEqual([call.fi]);
    await database.update(shops).set({ orderPageVisible: true });
    const answer = await ask("fi", "Miten perun varauksen?");
    expect([texts(answer), answer.staff]).toEqual([[`${call.fi} Jos sinulla on linkki varauksesi sivulle, voit pyytää perumista myös siellä.`], true]);
    expect(texts(await ask("en", "How do I cancel?"))).toEqual([`${call.en} If you have the link to your reservation’s page, you can also ask to cancel there.`]);
    const { facts } = await readShop(database, "en");
    const own = { question: { fi: null, en: null }, answer: { fi: "Soita.", en: "Call us." }, enabled: true };
    expect(texts(buildAnswer({ kind: "topic", key: "change", found: [] }, { ...facts, staffAnswers: new Map([["change", own]]) }))).toEqual(["Call us."]);
    await database.update(shops).set({ orderPageVisible: false });
  });

  it("gives the pickup place and the phone number from Settings", async () => {
    expect((await ask("en", "Where do I pick up")).blocks).toEqual([{ kind: "place", name: "Pori market square", address: "Kauppatori, Pori", time: "16:00", note: "Tell your number." }]);
    expect((await ask("fi", "Mikä on puhelinnumero")).blocks).toEqual([{ kind: "contact", phone: "+358401234567", email: null, hours: null }]);
  });

  describe("\"Tell me if Friday frees up\" (#1196, #1200)", () => {
    const wait = (answer: ChatAnswer) => answer.next.filter((button) => button.kind === "wait");
    const TUESDAY_FULL = [{ kind: "wait", productId: "blue", packageId: "blue-10", date: "2027-07-13" }];

    it("offers the waiting list for the day named, in the berry's main size, only when nothing fits that day", async () => {
      await database.update(shops).set({ waitingListVisible: true });
      for (const [locale, question] of [["en", "Do you have bilberries on Tuesday?"], ["fi", "Onko mustikkaa tiistaina?"], ["en", "Which days are free on Tuesday?"]] as const) {
        const answer = await ask(locale, question);
        expect([wait(answer), answer.next[0]], question).toEqual([TUESDAY_FULL, TUESDAY_FULL[0]]);
      }
      // Thursday has 3 l: no 5 l bucket fits, so the 10 l bucket can wait.
      expect(wait(await ask("en", "Bilberries on Thursday?"))).toEqual([{ ...TUESDAY_FULL[0], date: "2027-07-15" }]);
      // Monday has room, Wednesday takes no orders, and a question without a day has nothing to wait for.
      for (const question of ["Bilberries on Monday?", "Bilberries on Wednesday?", "Which days are free for bilberry?", "Do you have bilberries?"]) expect(wait(await ask("en", question)), question).toEqual([]);
    });

    it("offers it for a berry whose every day is full", async () => {
      await database.update(shops).set({ waitingListVisible: true });
      await database.update(availability).set({ reservedMl: sql`capacity_ml` });
      for (const question of ["Do you have bilberries on Monday?", "Which days are free on Monday?"]) {
        expect(wait(await ask("en", question)), question).toEqual([{ ...TUESDAY_FULL[0], date: "2027-07-12" }]);
      }
    });

    it("opens the form from its link only while the day can still wait; otherwise the reservation shows the days", async () => {
      const waitFor = async (wait: string) => (await loadReserve("en", { product: "blue", package: "blue-10", wait }))!.reservation!.waitFor;
      expect(await waitFor("2027-07-13")).toBeUndefined();
      await database.update(shops).set({ waitingListVisible: true });
      expect(await waitFor("2027-07-13")).toEqual({ productId: "blue", packageId: "blue-10", date: "2027-07-13" });
      // Free again, closed, past, or marked sold out by staff.
      await database.insert(availability).values(day("2027-07-09", 20_000, 20_000));
      for (const day of ["2027-07-12", "2027-07-14", "2027-07-09"]) expect(await waitFor(day), day).toBeUndefined();
      await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.id, "blue-2027-07-13"));
      expect(await waitFor("2027-07-13")).toBeUndefined();
    });

    it("offers nothing while the list is off, the shop is paused, or staff marked the day sold out", async () => {
      expect(wait(await ask("en", "Do you have bilberries on Tuesday?"))).toEqual([]);
      await database.update(shops).set({ waitingListVisible: true });
      await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.id, "blue-2027-07-13"));
      expect(wait(await ask("en", "Do you have bilberries on Tuesday?"))).toEqual([]);
      await database.update(shops).set({ active: false });
      expect(wait(await ask("en", "Do you have bilberries on Thursday?"))).toEqual([]);
    });

    it("offers any new day for one clear berry without a free day, after a day the customer named (#1209)", async () => {
      const newDays = (productId: string, coming: boolean) => [{ kind: "wait", productId, packageId: `${productId}-10`, date: null, coming }];
      const LINGON = ["Is there lingonberry?", "Which days are free for lingonberry?", "When does lingonberry come?"];
      for (const question of LINGON) expect(wait(await ask("en", question)), question).toEqual([]);
      await database.update(shops).set({ waitingListVisible: true });
      for (const question of LINGON) expect(wait(await ask("en", question)), question).toEqual(newDays("lingon", true));
      // Bilberry has free days, and a berry that only staff sell never offers it.
      for (const question of ["Do you have bilberries?", "Do you have raspberries?"]) expect(wait(await ask("en", question)), question).toEqual([]);

      await database.update(availability).set({ reservedMl: sql`capacity_ml` });
      expect(wait(await ask("en", "Do you have bilberries?"))).toEqual(newDays("blue", false));
      expect(wait(await ask("en", "Do you have bilberries on Monday?"))).toEqual([{ ...TUESDAY_FULL[0], date: "2027-07-12" }]);
      // Wednesday takes no orders, so nobody can wait for it.
      expect(wait(await ask("en", "Do you have bilberries on Wednesday?"))).toEqual(newDays("blue", false));
      // Two berries could be meant.
      expect(wait(await ask("en", "Which days are free?"))).toEqual([]);

      const link = async (productId: string) => (await loadReserve("en", { product: productId, package: `${productId}-10`, wait: "new" }))!.reservation!.waitFor;
      expect(await link("lingon")).toEqual({ productId: "lingon", packageId: "lingon-10", newDays: true });
      // 5 l fits a day now: the reservation shows the days instead.
      await database.update(availability).set({ reservedMl: 35_000 }).where(eq(availability.id, "blue-2027-07-12"));
      expect(await link("blue")).not.toMatchObject({ newDays: true });
      await database.update(shops).set({ active: false });
      expect(wait(await ask("en", "Is there lingonberry?"))).toEqual([]);
    });
  });

  describe("when no berry has a free day", () => {
    const QUESTIONS = { fi: ["Onko teillä mansikoita?", "Mikä päivä on vapaana?", "Voinko tulla huomenna?", "Mitä marjoja teillä on nyt?", "Miten varaan?"], en: ["do you have strawberries", "Which days are free", "Can I come tomorrow?", "What do you have now", "how do I order"] };
    const CALL_US = { fi: "Vapaita päiviä ei ole juuri nyt. Soita tai laita viesti, niin autamme.", en: "There are no free days right now. Call or send a message and we will help." };
    const shown = (answer: ChatAnswer) => JSON.stringify(answer.blocks);
    const fillLingonberry = async () => {
      await database.update(harvestSeasons).set({ startDate: "2027-07-01" }).where(eq(harvestSeasons.id, "summer-lingon"));
      await database.insert(availability).values({ ...day("2027-07-12", 10_000, 10_000), id: "lingon-2027-07-12", productId: "lingon", seasonId: "summer-lingon" });
    };

    it("says that every day is taken, offers no reservation and lists nothing empty", async () => {
      await database.update(availability).set({ reservedMl: sql`${availability.capacityMl}` });
      await fillLingonberry();
      for (const locale of ["fi", "en"] as const) {
        for (const question of QUESTIONS[locale]) {
          const answer = await ask(locale, question);
          expect(texts(answer), question).toContain(CALL_US[locale]);
          expect(answer.staff, question).toBe(true);
          expect(shown(answer), question).not.toMatch(/You can reserve now|Nyt voit varata|These days are free|Nämä päivät|: \.|Which berry|Mitä marjaa/);
          expect(answer.next.some((button) => button.kind === "link"), question).toBe(false);
        }
      }
    });

    it("says when the first harvest starts before any has started, while no day is on sale yet", async () => {
      vi.setSystemTime(new Date("2027-06-20T09:00:00.000Z"));
      await database.delete(availability);
      for (const locale of ["fi", "en"] as const) {
        for (const question of QUESTIONS[locale]) {
          const answer = await ask(locale, question);
          expect(texts(answer), question).toContain(locale === "fi" ? "Vapaita päiviä ei ole juuri nyt. Sato alkaa 1.7." : "There are no free days right now. The harvest starts 1 July.");
          expect(answer.next.some((button) => button.kind === "link"), question).toBe(false);
        }
      }
    });

    it("names the berry still to come when another one's harvest is on but full", async () => {
      await database.update(availability).set({ reservedMl: sql`${availability.capacityMl}` });
      for (const [locale, coming] of [["fi", "Puolukka: sato alkaa 20.7."], ["en", "Lingonberry: the harvest starts on 20 July."]] as const) {
        const answer = await ask(locale, QUESTIONS[locale][1]);
        expect([texts(answer), answer.staff]).toEqual([[CALL_US[locale], coming], true]);
      }
    });

    it("labels each berry's button with its name when several have free days", async () => {
      await database.update(harvestSeasons).set({ startDate: "2027-07-01" }).where(eq(harvestSeasons.id, "summer-lingon"));
      await database.insert(availability).values({ ...day("2027-07-12", 10_000, 0), id: "lingon-2027-07-12", productId: "lingon", seasonId: "summer-lingon" });
      for (const [locale, labels] of [["fi", ["Mustikka", "Puolukka"]], ["en", ["Bilberry", "Lingonberry"]]] as const) {
        const answer = await ask(locale, QUESTIONS[locale][1]);
        expect(answer.next.map((button) => [button.kind === "topic" && button.productId, button.kind !== "wait" && button.label])).toEqual([["blue", labels[0]], ["lingon", labels[1]]]);
      }
    });

    it("keeps the normal answers while one berry still has a free day", async () => {
      await fillLingonberry();
      expect(texts(await ask("en", "do you have strawberries"))).toEqual(["We do not sell that.", "We sell these now: Bilberry."]);
      const days = await ask("fi", "Mikä päivä on vapaana?");
      expect([texts(days), days.next.map((button) => button.kind === "topic" && button.productId)]).toEqual([["Mitä marjaa haluat?"], ["blue"]]);
      const now = await ask("en", "What do you have now");
      expect([texts(now), now.next[0]]).toEqual([["You can reserve now:"], { kind: "link", page: "reserve", label: "Reserve berries" }]);
      expect(now.blocks[1]).toMatchObject({ items: [{ productId: "blue", state: "available" }, { productId: "lingon", state: "full" }, { productId: "rasp", state: "ask" }] });
    });
  });

  it("leads to the page Become a picker while it is on (#1471)", async () => {
    await database.update(shops).set({ pickersVisible: true });
    for (const [locale, question, said, label] of [
      ["fi", "Miten pääsen poimijaksi?", "Voit tulla mukaan poimijatiimiimme. Tarkistamme marjojen laadun ja ostamme ne, jotka kelpaavat. Ilmoittaudu, niin soitamme sinulle.", "Tule poimijaksi"],
      ["en", "How do I become a picker?", "You can join our picking team. We check the quality and buy the berries that pass. Sign up and we will call you.", "Become a picker"],
    ] as const) {
      const answer = await ask(locale, question);
      expect([answer.topic, texts(answer), answer.next, answer.staff]).toEqual(["picker", [said], [{ kind: "link", page: "picker", label }], false]);
    }
  });

  it("has no way to the page Become a picker while it is off, and offers staff (#1471)", async () => {
    // Staff's sentence may tell how to sign up: nobody can now.
    const sentence = { fi: "Täytä lomake.", en: "Fill in the form." };
    const facts = async (locale: "fi" | "en") => ({ ...(await readShop(database, locale)).facts, staffAnswers: new Map([["picker", { question: { fi: null, en: null }, answer: sentence, enabled: true }]]) });
    for (const [locale, question, said] of [
      ["fi", "Tarvitsetteko poimijoita?", "Emme ota nyt uusia poimijoita. Jos haluat kysyä lisää, kirjoita viesti tai soita meille."],
      ["en", "Can I work for you as a picker?", "We are not taking new pickers now. If you want to ask more, write a message or call us."],
    ] as const) {
      const answer = await ask(locale, question);
      expect([answer.topic, texts(answer), answer.next, answer.staff]).toEqual(["picker", [said], [], true]);
      expect(texts(buildAnswer({ kind: "topic", key: "picker", found: [] }, await facts(locale)))).toEqual([said]);
    }
    await database.update(shops).set({ pickersVisible: true });
    expect(texts(buildAnswer({ kind: "topic", key: "picker", found: [] }, await facts("en")))[1]).toBe(sentence.en);
  });

  it("never gives a berry price to a question that is not about the shop", async () => {
    for (const question of ["How much is a car?", "Paljonko iPhone maksaa?"]) {
      const answer = await ask("en", question);
      expect([answer.topic, answer.blocks.some((block) => block.kind === "prices")]).toEqual([null, false]);
    }
  });

  it("sends complaints and questions about an own reservation to staff, without facts", async () => {
    for (const question of ["The berries were mouldy", "Is my order confirmed", "Am I on the waiting list?"]) {
      const answer = await ask("en", question);
      expect([answer.topic, answer.staff, answer.blocks.map((block) => block.kind)]).toEqual([null, true, ["text"]]);
    }
  });
});
