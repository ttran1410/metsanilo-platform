import { describe, expect, it } from "vitest";
import type { ChatFacts } from "@/domain/chat/answer";
import { berryWords, matchQuestion } from "@/domain/chat/match";
import type { OrderDraft } from "@/domain/chat/order";
import { readOrder } from "@/domain/chat/order-words";
import { replyTo, type ChatMessage } from "@/domain/chat/reply";
import type { ChatShop } from "@/domain/chat/shop";
import type { HomeProduct } from "@/domain/storefront-offer";
import { questionInput } from "@/app/api/public/chat/schema";

/** A Tuesday. */
const TUESDAY = "2027-08-03";
const THURSDAY = "2027-08-05", FRIDAY = "2027-08-06", SATURDAY = "2027-08-07";

const day = (date: string, remainingMl: number, more = {}) => ({ date, remainingMl, acceptsOrders: true, soldOut: remainingMl === 0, ...more });
const size = (id: string, litres: number, priceCents: number) => ({ id, label: `${litres} l`, volumeMl: litres * 1000, priceCents });
const berry = (id: string, name: string, values: Partial<HomeProduct> = {}): HomeProduct => ({
  id, name, description: "", media: [], reservable: true, availableFrom: "2027-07-01", availableThrough: "2027-09-30",
  packages: [size(`${id}-10`, 10, 4700), size(`${id}-5`, 5, 2500), size(`${id}-2`, 2, 1200)],
  // Thursday has room for four buckets, Friday is full, Saturday has 8 l, Sunday is closed.
  dates: [day(THURSDAY, 40_000), day(FRIDAY, 0), day(SATURDAY, 8_000), day("2027-08-08", 50_000, { acceptsOrders: false })], ...values,
});
const PRODUCTS = [berry("mu", "Bilberry"), berry("pu", "Lingonberry"), berry("va", "Raspberry", { reservable: false }), berry("ka", "Chanterelle", { availableFrom: "2027-08-20", dates: [] })];
const BERRIES = [["mu", "Mustikka", "Bilberry"], ["pu", "Puolukka", "Lingonberry"], ["ka", "Kantarelli", "Chanterelle"], ["va", "Vadelma", "Raspberry"]].map(([id, nameFi, nameEn]) => berryWords({ id, nameFi, nameEn }));

const pickup = { name: "Market", address: "Square 1", instructions: "", time: "16:00" };
function shop(facts: Partial<ChatFacts> = {}, ordersOn = true): ChatShop {
  return {
    shopId: "shop-main", chatOn: true, writeToStaff: true, ordersOn, promise: { fi: "", en: "" }, country: "FI", today: TUESDAY, berries: BERRIES, staffWords: { topics: [], off: [] },
    facts: { locale: "en", today: TUESDAY, paused: false, seasonOver: false, products: PRODUCTS, pickup, contact: { phone: "+358401234567", email: "", hours: "" }, paymentMethods: ["CASH"], country: "FI", usualCity: "Pori", waitingList: true, ...facts },
  };
}
const say = (message: Omit<Extract<ChatMessage, { question: string }>, "locale"> | { draft: OrderDraft }, facts?: Partial<ChatFacts>, ordersOn?: boolean) => replyTo(shop(facts, ordersOn), { locale: "en", ...message } as ChatMessage);
const start = (question: string) => say({ question }).answer.order;
const FULL: OrderDraft = { productId: "mu", volumeMl: 10_000, date: THURSDAY, method: "PICKUP" };

describe("what the words tell", () => {
  const read = (question: string) => {
    const { productIds, amountMl, amountUnclear, day: date, dayUnclear, method } = readOrder(question, BERRIES, TUESDAY);
    return [productIds.join("+"), amountUnclear ? "?" : amountMl ?? null, dayUnclear ? "?" : date ?? null, method ?? null];
  };
  it.each<[string, (string | number | null)[]]>([
    ["Haluaisin 10 litraa mustikkaa torstaiksi", ["mu", 10_000, THURSDAY, null]],
    ["I would like 10 litres of bilberries for Thursday", ["mu", 10_000, THURSDAY, null]],
    ["kymmenen litraa puolukkaa kotiin perjantaina", ["pu", 10_000, FRIDAY, "DELIVERY"]],
    ["2,5 l mustikkaa", ["mu", 2_500, null, null]],
    ["2.5 litres of bilberries", ["mu", 2_500, null, null]],
    ["mustikkaa 10l 5.8.", ["mu", 10_000, THURSDAY, null]],
    ["mustikkaa 5.8. 10 litraa, noudan itse", ["mu", 10_000, THURSDAY, "PICKUP"]],
    ["mustikkaa 5. elokuuta", ["mu", null, THURSDAY, null]],
    ["bilberries on 5th of August", ["mu", null, THURSDAY, null]],
    ["bilberries on August 5", ["mu", null, THURSDAY, null]],
    // The weekday belongs to the date, also in another week.
    ["torstaina 12.8.", ["", null, "2027-08-12", null]],
    ["torstaina 13.8.", ["", null, "?", null]],
    ["ylihuomenna", ["", null, THURSDAY, null]],
    ["the day after tomorrow", ["", null, THURSDAY, null]],
    // A day that has gone is next year's, and 31.2. is no day.
    ["2.8.", ["", null, "2028-08-02", null]],
    ["31.2.", ["", null, null, null]],
    // A time is not a date.
    ["noudan klo 10.12", ["", null, null, "PICKUP"]],
    // More than one, or not sure: the chat asks.
    ["10 litraa mustikkaa ja 5 litraa puolukkaa", ["mu+pu", "?", null, null]],
    ["kaksi 10 litran ämpäriä", ["", "?", null, null]],
    ["2 x 10 l", ["", "?", null, null]],
    ["pari 10 litran ämpäriä", ["", "?", null, null]],
    ["5-10 litraa", ["", "?", null, null]],
    ["yksi 10 litran ämpäri", ["", 10_000, null, null]],
    ["torstaina tai perjantaina", ["", null, "?", null]],
    ["5.-7.8.", ["", null, "?", null]],
    ["next Friday", ["", null, "?", null]],
    ["2 ämpäriä mustikkaa", ["mu", null, null, null]],
    ["5 kg mustikkaa", ["mu", null, null, null]],
    ["haen tai tuokaa kotiin", ["", null, null, null]],
    ["1/2 litraa mustikkaa", ["mu", "?", null, null]],
    ["1 010 litraa mustikkaa", ["mu", 1_010_000, null, null]],
    ["sata kymmenen litraa", ["", "?", null, null]],
    ["one hundred and ten litres", ["", "?", null, null]],
    ["a pair of 10 litre buckets", ["", "?", null, null]],
    ["10l bilberries x2", ["mu", "?", null, null]],
    ["10 litran ämpäreitä", ["", "?", null, null]],
    ["10 litraa mustikkaa ja mansikkaa", ["mu", "?", null, null]],
    // Times, prices, weights, phone numbers and postal codes are neither litres nor days.
    ["10 litraa mustikkaa klo 16-18", ["mu", 10_000, null, null]],
    ["10 litres of bilberries on Thursday at 4 pm", ["mu", 10_000, THURSDAY, null]],
    ["10 litraa mustikkaa, 040 123 4567, 28100 Pori", ["mu", 10_000, null, null]],
    ["10 litraa mustikkaa 5.8. klo 16.30", ["mu", 10_000, THURSDAY, null]],
    ["haen noin 9.10", ["", null, null, "PICKUP"]],
    ["lauantaina 9.10", ["", null, SATURDAY, null]],
    ["9.10.", ["", null, "2027-10-09", null]],
    ["24.12", ["", null, "2027-12-24", null]],
    ["2.5 kg mustikkaa", ["mu", null, null, null]],
    ["mustikat 5.8.", ["mu", null, THURSDAY, null]],
    ["joulukuusi 5", ["", null, null, null]],
    // Several days, or a day that is not the one.
    ["5-7.8.", ["", null, "?", null]],
    ["5-7 August", ["", null, "?", null]],
    ["August 5-7", ["", null, "?", null]],
    ["5 or 6 August", ["", null, "?", null]],
    ["torstain jälkeen", ["", null, "?", null]],
    ["ennen torstaita", ["", null, "?", null]],
    ["5.8. jälkeen", ["", null, "?", null]],
    ["after Thursday", ["", null, "?", null]],
    ["any day except Thursday", ["", null, "?", null]],
    ["torstaina klo 16 jälkeen", ["", null, THURSDAY, null]],
    // How not is not how.
    ["ilman kotiinkuljetusta", ["", null, null, null]],
    ["without delivery", ["", null, null, null]],
    ["for the nursing home", ["", null, null, null]],
    ["bring them to my home", ["", null, null, "DELIVERY"]],
  ])("%s", (question, expected) => expect(read(question)).toEqual(expected));

  it("also tells the day of an ordinary question", () => {
    expect(matchQuestion("Onko mustikkaa 5.8.?", BERRIES, TUESDAY)).toMatchObject({ key: "days", productId: "mu", date: THURSDAY });
    expect(matchQuestion("Do you have bilberries on 5 August?", BERRIES, TUESDAY)).toMatchObject({ key: "days", productId: "mu", date: THURSDAY });
    expect(matchQuestion("Paljonko 2.5 litraa mustikkaa maksaa?", BERRIES, TUESDAY)).toMatchObject({ key: "price", date: undefined });
    // A price or a weight is no day.
    for (const question of ["Onko 2.5 kg mustikkaa saatavilla?", "Onko mustikka 5.10 €?"]) expect(matchQuestion(question, BERRIES, TUESDAY), question).toMatchObject({ kind: "berry", productId: "mu" });
  });

  it.each([
    ["Haluaisin noutaa 5.8. klo 16", "pickup"], ["Voinko noutaa ylihuomenna?", "pickup"], ["Oletteko torilla 5.8.?", "pickup"], ["Can I pick up on 5 August?", "pickup"], ["Voinko hakea klo. 10.12?", "pickup"],
    ["Tuletteko 5.8. Poriin?", "delivery"], ["Alkaako sato 15.7.?", "season"], ["Can I return the bucket on 5 August?", "large"], ["Oletteko auki 24.12.?", "contact"], ["How do I pay on 5 August?", "pay"],
  ])("keeps the subject when a question names a date: %s", (question, key) => {
    expect(matchQuestion(question, BERRIES, TUESDAY)).toMatchObject({ kind: "topic", key });
  });

  it("still takes thanks with a date as thanks", () => expect(matchQuestion("Kiitos, nähdään 5.8.!", BERRIES, TUESDAY).kind).toBe("thanks"));
});

describe("which words start an order", () => {
  it.each(["Haluaisin 10 litraa mustikkaa torstaiksi", "Haluaisin tilata mustikkaa", "mustikkaa 10 litraa", "Varaan 10 litraa", "Haluaisin tilata 10 litraa torstaiksi", "Hei, ottaisin mustikkaa kotiin", "I would like 10 litres of bilberries", "I'd like bilberries", "I want to order 10 litres for my grandmother", "bilberries, 5 l, on 5 May", "Hello, I will take 10 litres of bilberries", "Haluan 10 litraa puhtaita mustikoita"])("%s", (question) => {
    expect(start(question)).toBeDefined();
  });

  it.each([
    "Onko mustikkaa perjantaina?", "Is there bilberry on Friday?", "Haluan tietää, paljonko 10 litraa mustikkaa maksaa", "Voisinko saada 10 litraa mustikkaa", "Can I have 10 litres of bilberries",
    "I want to know the price of 10 litres of bilberries", "En halua mustikkaa 10 litraa", "I don't want 10 litres of bilberries", "Ostin 10 litraa mustikkaa", "I bought 10 litres of bilberries",
    "Haluan perua 10 litraa mustikkaa", "I want to cancel 10 litres of bilberries", "Haluan siirtää varausta lauantaille", "10 litraa mustikkaa oli homeessa", "Haluaisin 10 litraa mustikkaa, olen allerginen", "Haluan puhua ihmisen kanssa",
    "Haluan leipoa mustikkapiirakan", "Haluan pakastaa mustikkaa", "mustikka", "Haluaisin mansikoita", "Haluaisin varata", "hei",
    // A complaint, a return or a refusal.
    "Mustikat olivat pilalla, 10 litraa", "10 litraa mustikkaa oli mätää", "Mustikoissa oli matoja, 10 litraa", "10 litres of bilberries were spoiled", "Ette toimittaneet 10 litraa mustikkaa", "Mustikat jäivät saamatta, 10 litraa", "I want to return 10 litres of bilberries", "Haluan palauttaa 10 litraa mustikkaa",
    "I won't take 10 litres of bilberries", "I cannot take 10 litres of bilberries", "He eivät halua 10 litraa mustikkaa",
    // An order that was made already.
    "Olen tilannut 10 litraa mustikkaa torstaiksi", "I have an order of 10 litres of bilberries", "Minulla on varaus, 10 litraa mustikkaa", "Maksoin 10 litraa mustikkaa", "We paid for 10 litres of bilberries",
    // A question without a question mark.
    "Koska saan 10 litraa mustikkaa", "Monelta 10 litraa mustikkaa haetaan", "Paljon 10 litraa mustikkaa kustantaa", "Should I order 10 litres of bilberries", "Will 10 litres of bilberries fit in my car", "Have you 10 litres of bilberries",
    "Haluan kysyä mustikasta", "I want to know about bilberries", "I need help with bilberries",
    // Working as a picker is not buying (#1471).
    "Haluan mustikan poimijaksi", "Haluan tulla poimimaan mustikkaa", "Haluaisin poimijaksi, minulla on 10 litraa mustikkaa", "I want to be a picker for bilberries",
    // Only staff sell it, or its harvest has not started.
    "Haluaisin 5 litraa vadelmaa", "Haluaisin 5 litraa kantarellia",
  ])("%s does not", (question) => {
    const { answer, counted } = say({ question });
    expect([answer.order, counted === null]).toEqual([undefined, false]);
  });

  it("starts nothing while orders are off, the shop is paused or the season is over, and offers no button", () => {
    for (const [facts, on] of [[{}, false], [{ paused: true }, true], [{ seasonOver: true }, true]] as const) {
      expect(say({ question: "I would like 10 litres of bilberries" }, facts, on).answer.order).toBeUndefined();
      expect(say({ question: "Do you have bilberries?" }, facts, on).answer.next.some(({ kind }) => kind === "order")).toBe(false);
    }
  });

  it("offers \"Reserve here\" beside the page, with the berry and the free day of the question", () => {
    const { answer } = say({ question: "Do you have bilberries on Thursday?" });
    expect(answer.next.slice(0, 2)).toEqual([
      { kind: "order", draft: { productId: "mu", date: THURSDAY }, label: "Reserve here" },
      { kind: "link", page: "reserve", productId: "mu", label: "Open the reservation page" },
    ]);
    // A full day is not carried.
    expect(say({ question: "Do you have bilberries on Friday?" }).answer.next).toContainEqual({ kind: "order", draft: { productId: "mu" }, label: "Reserve here" });
  });
});

describe("the steps of an order", () => {
  it("asks only for what is missing, and ends with the size and the price", () => {
    expect(start("I would like 10 litres of bilberries for Thursday")).toMatchObject({ step: "method", notes: [], draft: { productId: "mu", volumeMl: 10_000, date: THURSDAY }, pickup });
    expect(start("I want 10 litres")).toMatchObject({ step: "berry", berries: [{ productId: "mu" }, { productId: "pu" }] });
    expect(start("I want bilberries")).toMatchObject({ step: "amount", amounts: [2, 5, 10, 20, 30].map((litres) => ({ volumeMl: litres * 1000 })) });
    expect(start("I want 5 litres of bilberries")).toMatchObject({ step: "day", days: [{ date: THURSDAY }, { date: SATURDAY }], more: false });
    expect(say({ draft: { ...FULL, volumeMl: 30_000 } }).answer.order).toMatchObject({ step: "details", berry: { name: "Bilberry", size: { packageId: "mu-10", quantity: 3, priceCents: 14_100 } }, paymentMethods: ["CASH"] });
  });

  it("takes neither of two berries, and offers those two", () => {
    expect(start("I would like bilberries and lingonberries, 10 litres")).toMatchObject({ step: "berry", notes: [{ kind: "two-berries" }], draft: { volumeMl: 10_000 } });
  });

  it("explains an amount that is not sold or that no day has", () => {
    expect(start("I want 7 litres of bilberries")).toMatchObject({ step: "amount", notes: [{ kind: "sizes", volumesMl: [2_000, 5_000, 10_000], severalMl: 10_000 }], draft: { productId: "mu" } });
    expect(start("I want 50 litres of bilberries")).toMatchObject({ step: "amount", notes: [{ kind: "too-much", volumeMl: 50_000 }] });
    // 1,010 litres is more buckets than one reservation takes.
    expect(start("I want 1010 litres of bilberries")).toMatchObject({ step: "amount", notes: [{ kind: "sizes" }] });
  });

  it("offers other days and the waiting list for a day without room, and knows when it is asked again", () => {
    const full = start("I want 10 litres of bilberries for Friday");
    expect(full).toMatchObject({ step: "day", notes: [{ kind: "day", date: FRIDAY, reason: "full", again: false }], days: [{ date: THURSDAY }], wait: { productId: "mu", packageId: "mu-10", date: FRIDAY } });
    expect(full!.draft).toEqual({ productId: "mu", volumeMl: 10_000, missedDate: FRIDAY });
    expect(say({ question: "Friday", draft: full!.draft }).answer.order).toMatchObject({ notes: [{ kind: "day", again: true }] });
    expect(start("I want 10 litres of bilberries for Saturday")).toMatchObject({ notes: [{ kind: "day", reason: "few", remainingMl: 8_000 }] });
    const closed = start("I want 10 litres of bilberries for Sunday");
    expect([closed!.notes, closed!.step === "day" && closed!.wait]).toEqual([[{ kind: "day", date: "2027-08-08", remainingMl: 50_000, reason: "closed", again: false }], undefined]);
    const off = say({ question: "I want 10 litres of bilberries for Friday" }, { waitingList: false }).answer.order!;
    expect(off.step === "day" && off.wait).toBeUndefined();
  });

  it("takes a weekday with any ending in an open reservation (#1211)", () => {
    for (const word of ["keskiviikko", "keskiviikkona", "keskiviikoksi", "keskiviikolle"]) {
      const { order } = say({ question: word, draft: { productId: "mu", volumeMl: 10_000 } }).answer;
      expect(order?.notes, word).toMatchObject([{ kind: "day", date: "2027-08-04" }]);
    }
    for (const word of ["torstaiksi", "torstaille"]) expect(say({ question: word, draft: { productId: "mu", volumeMl: 10_000 } }).answer.order, word).toMatchObject({ step: "method", draft: { date: THURSDAY } });
  });

  it("checks a finished draft again, so litres that somebody took keep everything else", () => {
    const taken = [berry("mu", "Bilberry", { dates: [day(THURSDAY, 0), day(SATURDAY, 20_000)] })];
    expect(say({ draft: FULL }, { products: taken }).answer.order).toMatchObject({ step: "day", draft: { productId: "mu", volumeMl: 10_000, method: "PICKUP", missedDate: THURSDAY }, days: [{ date: SATURDAY }] });
  });

  it("ends when the shop is paused in the middle, and says so", () => {
    const { answer } = say({ draft: FULL }, { paused: true });
    expect([answer.order, answer.staff, JSON.stringify(answer.blocks)]).toEqual([undefined, true, expect.stringContaining("Online reservations are paused")]);
  });
});

describe("typed words during an order", () => {
  const during = (question: string, draft: OrderDraft = { productId: "mu" }) => say({ question, draft });

  it("takes new facts, also a bare number for the litres", () => {
    expect(during("40").answer.order).toMatchObject({ step: "day", draft: { volumeMl: 40_000 } });
    for (const [answer, litres] of [["kymmenen", 10], ["ten please", 10], ["10.", 10], ["10 kiitos", 10], ["5", 5]] as const) expect(during(answer).answer.order, answer).toMatchObject({ step: "day", draft: { volumeMl: litres * 1000 } });
    expect(during("2,5").answer.order).toMatchObject({ step: "amount", notes: [{ kind: "sizes" }] });
    expect(during("lauantaina", { productId: "mu", volumeMl: 5_000 }).answer.order).toMatchObject({ step: "method", draft: { date: SATURDAY } });
    expect(during("haen itse", { productId: "mu", volumeMl: 5_000, date: SATURDAY }).answer.order).toMatchObject({ step: "details", draft: { method: "PICKUP" } });
    expect(during("puolukkaa", FULL).answer.order).toMatchObject({ step: "details", draft: { ...FULL, productId: "pu" } });
  });

  it("never makes a typed yes more than a hint to press the button", () => {
    for (const yes of ["Kyllä", "yes", "OK"]) expect(during(yes, FULL).answer.order).toMatchObject({ step: "details", notes: [{ kind: "press-button" }] });
    for (const yes of ["Confirm the reservation", "yes, confirm", "Vahvista varaus", "Lähetä varauspyyntö", "Send reservation request"]) expect(during(yes, FULL).answer.order, yes).toMatchObject({ step: "details", notes: [{ kind: "press-button" }] });
    expect(during("yes").answer.order).toMatchObject({ step: "amount", notes: [] });
  });

  it("stops when asked", () => {
    for (const stop of ["lopeta", "peru", "Stop", "cancel", "ei kiitos", "no", "en haluakaan"]) expect(during(stop, FULL)).toMatchObject({ counted: null, answer: { orderStopped: true } });
    expect(during("stop", FULL).answer.order).toBeUndefined();
  });

  it("answers a question and goes on from the same step", () => {
    const { answer, counted } = during("How do I pay?", FULL);
    expect([answer.topic, counted, answer.askHelped]).toEqual(["pay", "pay", false]);
    expect(answer.order).toMatchObject({ step: "details", draft: FULL, notes: [{ kind: "continue" }] });
    const days = during("Do you have lingonberries on Thursday?");
    expect(days.answer.order).toMatchObject({ draft: { productId: "mu" } });
    expect(days.answer.next.some(({ kind }) => kind === "order")).toBe(false);
  });

  it("hands complaints, changes and people over to staff at every step", () => {
    for (const draft of [{}, { productId: "mu" }, FULL]) {
      for (const question of ["Mustikat olivat homeessa", "Mustikat olivat pilalla", "Mulla on pähkinäallergia", "I am allergic to nuts", "Haluan puhua ihmisen kanssa", "Haluan muuttaa varausta", "I need to cancel my reservation", "Onko varaukseni vahvistettu"]) {
        const { answer } = during(question, draft);
        expect([answer.order, answer.staff], question).toEqual([undefined, true]);
      }
    }
  });

  it("neither keeps nor counts words it does not understand, which can be a name", () => {
    expect(during("maija virtanen", FULL)).toMatchObject({ counted: null, answer: { order: { step: "details" } } });
    expect(during("maija virtanen", FULL).match).toBeUndefined();
  });
});

describe("the address of the steps", () => {
  it("takes back every draft it gives, also after an amount that nobody sells", () => {
    for (const question of ["Haluaisin tilata 20000 litraa", "Haluaisin tilata 0 litraa"]) {
      const draft = start(question)!.draft;
      expect([draft, questionInput.safeParse({ locale: "fi", draft }).success], question).toEqual([{}, true]);
    }
  });

  it("has no field for a name, a phone number or an address", () => {
    expect(questionInput.safeParse({ locale: "fi", draft: FULL }).success).toBe(true);
    for (const field of ["customerName", "mobile", "streetAddress"]) {
      expect(questionInput.safeParse({ locale: "fi", draft: { ...FULL, [field]: "x" } }).success, field).toBe(false);
      expect(questionInput.safeParse({ locale: "fi", draft: FULL, [field]: "x" }).success, field).toBe(false);
    }
  });
});
