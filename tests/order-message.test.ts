import { describe, expect, it } from "vitest";
import { blankIn, newOrderReply, orderMessage, publishQuestion, readyText, waitingMessage, type MessageMoment, type MessageOrder, type MessagePlace } from "@/domain/order-message";

const order = (values: Partial<MessageOrder> = {}): MessageOrder => ({
  publicReference: "R-1001", locale: "fi", customerName: "Aino Maria Korhonen", productNameFi: "Mustikka", productNameEn: "Blueberry", volumeMl: 10_000, fulfillmentDate: "2027-08-12",
  fulfillmentMethod: "PICKUP", pickupName: "Metsätori", pickupTime: "20:00", itemSubtotalCents: 7500, finalTotalCents: 7500, ...values,
});
const delivery = { fulfillmentMethod: "DELIVERY", finalTotalCents: 8250 } as const;
const noFee = { ...delivery, finalTotalCents: null };
const en = { locale: "en" } as const;

describe("the ready messages to a customer (#925)", () => {
  it.each<[string, Partial<MessageOrder>, MessageMoment, string, string]>([
    ["confirmed, pickup", {}, "CONFIRMED", "2027-08-10", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, torstai 12.8. klo 20.00 mennessä, Metsätori. Hinta 75 €.\nTerveisin Metsänilo"],
    ["confirmed, pickup, in English", en, "CONFIRMED", "2027-08-10", "Hello Aino! Your reservation is confirmed: Blueberry 10 l, Thursday 12 August by 20:00, Metsätori. Price €75.\nBest regards, Metsänilo"],
    ["confirmed, pickup without a place or time", { pickupName: null, pickupTime: null }, "CONFIRMED", "2027-08-10", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, torstai 12.8. Hinta 75 €.\nTerveisin Metsänilo"],
    ["confirmed, delivery", delivery, "CONFIRMED", "2027-08-10", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, kotiinkuljetus torstaina 12.8. Hinta 82,50 €, sisältää kuljetuksen.\nTerveisin Metsänilo"],
    ["confirmed, delivery fee not set", noFee, "CONFIRMED", "2027-08-10", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, kotiinkuljetus torstaina 12.8. Marjojen hinta 75 €. Ilmoitamme kuljetusmaksun erikseen.\nTerveisin Metsänilo"],
    ["confirmed, delivery fee not set, in English", { ...noFee, ...en }, "CONFIRMED", "2027-08-10", "Hello Aino! Your reservation is confirmed: Blueberry 10 l, delivery on Thursday 12 August. The berries cost €75. We will tell you the delivery fee separately.\nBest regards, Metsänilo"],
    ["confirmed after the planned day", {}, "CONFIRMED", "2027-08-13", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, Metsätori. Hinta 75 €.\nTerveisin Metsänilo"],
    ["ready today", {}, "READY", "2027-08-12", "Hei Aino! Marjasi ovat valmiina: Mustikka 10 l. Voit noutaa ne tänään klo 20.00 mennessä, Metsätori.\nTerveisin Metsänilo"],
    ["ready early, in English", en, "READY", "2027-08-11", "Hello Aino! Your berries are ready: Blueberry 10 l. You can pick them up on Thursday 12 August by 20:00, Metsätori.\nBest regards, Metsänilo"],
    ["ready after the planned day", {}, "READY", "2027-08-13", "Hei Aino! Marjasi ovat valmiina: Mustikka 10 l. Noutopaikka: Metsätori.\nTerveisin Metsänilo"],
    ["packed for delivery", delivery, "READY", "2027-08-11", "Hei Aino! Marjasi on pakattu: Mustikka 10 l. Tuomme ne torstaina 12.8.\nTerveisin Metsänilo"],
    ["packed for delivery after the planned day", delivery, "READY", "2027-08-13", "Hei Aino! Marjasi on pakattu: Mustikka 10 l.\nTerveisin Metsänilo"],
    ["on the way, in English", { ...delivery, ...en }, "OUT_FOR_DELIVERY", "2027-08-12", "Hello Aino! Your berries are on the way: Blueberry 10 l.\nBest regards, Metsänilo"],
  ])("%s", (_case, values, moment, today, expected) => {
    expect(orderMessage(order(values), moment, today)).toBe(expected);
  });

  const TODAY = "2027-08-10";
  it.each<[string, Partial<MessageOrder>, MessageMoment, string]>([
    ["received", {}, "NEW", "Hei Aino! Saimme varauksesi: Mustikka 10 l, torstai 12.8. Vahvistamme sen pian. Tiedot löydät täältä: [linkki]\nTerveisin Metsänilo"],
    ["received, in English", en, "NEW", "Hello Aino! We received your reservation: Blueberry 10 l, Thursday 12 August. We will confirm it soon. You can find the details here: [linkki]\nBest regards, Metsänilo"],
    ["confirmed", {}, "CONFIRMED", "Hei Aino! Varauksesi on vahvistettu: Mustikka 10 l, torstai 12.8. klo 20.00 mennessä, Metsätori. Hinta 75 €. Tiedot löydät täältä: [linkki]\nTerveisin Metsänilo"],
    ["cancelled", {}, "CANCELLED", "Hei Aino! Varauksesi R-1001 on peruttu. Tiedot löydät täältä: [linkki]\nTerveisin Metsänilo"],
    ["cancelled, in English", en, "CANCELLED", "Hello Aino! Your reservation R-1001 is cancelled. You can find the details here: [linkki]\nBest regards, Metsänilo"],
    ["not collected", {}, "NO_SHOW", "Hei Aino! Varaustasi R-1001 ei noudettu. Soita tai vastaa tähän viestiin, jos haluat vielä marjoja. Tiedot löydät täältä: [linkki]\nTerveisin Metsänilo"],
    ["not delivered, in English", { ...delivery, ...en }, "NO_SHOW", "Hello Aino! We could not deliver your reservation R-1001. Call us or answer this message if you still want berries. You can find the details here: [linkki]\nBest regards, Metsänilo"],
    ["asking for a review", {}, "REVIEW", "Hei Aino! Kiitos tilauksesta: Mustikka 10 l. Millainen kokemus oli? Voit kirjoittaa arvostelun täällä: [linkki]\nVoit myös vain vastata tähän viestiin.\nTerveisin Metsänilo"],
    ["asking for a review, in English", en, "REVIEW", "Hello Aino! Thank you for your order: Blueberry 10 l. How was it? You can write a review here: [linkki]\nYou can also just answer this message.\nBest regards, Metsänilo"],
  ])("with the link to the order's page (#1219): %s", (_case, values, moment, expected) => {
    expect(orderMessage(order(values), moment, TODAY, { withLink: true })).toBe(expected);
  });

  it("asks if an answer may be published, and for the stars", () => {
    expect(publishQuestion("fi", "Aino K.")).toBe("Kiitos palautteesta! Saammeko julkaista sen sivullamme nimellä Aino K.? Montako tähteä antaisit, 1–5?");
    expect(publishQuestion("en", "Aino K.")).toBe("Thank you for your feedback! May we publish it on our website with the name Aino K.? How many stars would you give, 1–5?");
  });
});

describe("the message to somebody on the waiting list (#1197)", () => {
  const place = (values: Partial<MessagePlace> = {}): MessagePlace => ({ language: "fi", name: "Kaisa Esimerkki", productName: { fi: "Mustikka", en: "Bilberry" }, wantedMl: 10_000, fulfillmentDate: "2027-08-06", dayOpen: true, freeMl: 5_000, ...values });
  it.each<[string, Partial<MessagePlace>, string[] | undefined, string]>([
    ["the day they wanted is free", {}, undefined, "Hei Kaisa! Meillä on nyt vapaana Mustikka 10 l perjantaina 6.8. Haluatko ne vielä? Vastaathan pian, koska marjoja voi varata myös verkkokaupasta.\nTerveisin Metsänilo"],
    ["the day they wanted is free, in English", { language: "en" }, undefined, "Hello Kaisa! We now have Bilberry 10 l free on Friday 6 August. Do you still want them? Please answer soon, because the berries can also be reserved online.\nBest regards, Metsänilo"],
    ["three other days", {}, ["2027-08-04", "2027-08-05", "2027-08-07"], "Hei Kaisa! Toivomasi päivä 6.8. on yhä täynnä. Meillä on vapaana Mustikka 10 l keskiviikkona 4.8., torstaina 5.8. ja lauantaina 7.8. Sopisiko jokin näistä päivistä? Kerro päivä, niin teemme varauksen.\nTerveisin Metsänilo"],
    ["one other day, in English", { language: "en" }, ["2027-08-04"], "Hello Kaisa! The day you wanted, Friday 6 August, is still full. We have Bilberry 10 l free on Wednesday 4 August. Would that suit you? Answer yes, and we will make the reservation.\nBest regards, Metsänilo"],
    // Offered from To contact: the wanted day has room, so it is not called full.
    ["another day while the wanted day has room", { freeMl: 10_000 }, ["2027-08-04"], "Hei Kaisa! Meillä on vapaana Mustikka 10 l keskiviikkona 4.8. Sopisiko se? Vastaa kyllä, niin teemme varauksen.\nTerveisin Metsänilo"],
    ["another day while the wanted day is closed or the berry not sold", { dayOpen: false, freeMl: 0 }, ["2027-08-04"], "Hei Kaisa! Meillä on vapaana Mustikka 10 l keskiviikkona 4.8. Sopisiko se? Vastaa kyllä, niin teemme varauksen.\nTerveisin Metsänilo"],
    ["another day for any new day", { fulfillmentDate: null, dayOpen: false, freeMl: 0, language: "en" }, ["2027-08-04"], "Hello Kaisa! We have Bilberry 10 l free on Wednesday 4 August. Would that suit you? Answer yes, and we will make the reservation.\nBest regards, Metsänilo"],
    ["the day found for any new day", { fulfillmentDate: null, suggestedDate: "2027-08-06", freeMl: 10_000 }, undefined, "Hei Kaisa! Meillä on nyt vapaana Mustikka 10 l perjantaina 6.8. Haluatko ne vielä? Vastaathan pian, koska marjoja voi varata myös verkkokaupasta.\nTerveisin Metsänilo"],
  ])("%s", (_case, values, days, expected) => {
    expect(waitingMessage(place(values), days ? { days } : {})).toBe(expected);
  });
});

describe("the reply that waits after New order in a conversation (#1204)", () => {
  // The owner accepted these words on 31 December 2026.
  const agreed = { productNameEn: "Bilberry", volumeMl: 5000, pickupName: "Kauppatori", itemSubtotalCents: 4500, finalTotalCents: 4500 };
  const home = { ...agreed, ...delivery, streetAddress: "Testikatu 4", postalCode: "28100", city: "Pori" };
  it.each<[string, Partial<MessageOrder>, { name?: string; confirmed: boolean }, string]>([
    ["confirmed", agreed, { confirmed: true }, "Hei Aino! Varauksesi on vahvistettu: Mustikka 5 l, torstai 12.8. klo 20.00 mennessä, Kauppatori. Hinta 45 €."],
    ["confirmed, in English", { ...agreed, ...en }, { confirmed: true }, "Hello Aino! Your reservation is confirmed: Bilberry 5 l, Thursday 12 August by 20:00, Kauppatori. Price €45."],
    ["not confirmed", agreed, { confirmed: false }, "Hei Aino! Varauksesi on kirjattu: Mustikka 5 l, torstai 12.8. klo 20.00 mennessä, Kauppatori. Hinta 45 €. Vahvistamme sen vielä erikseen."],
    ["not confirmed, in English", { ...agreed, ...en }, { confirmed: false }, "Hello Aino! We have written down your reservation: Bilberry 5 l, Thursday 12 August by 20:00, Kauppatori. Price €45. We will confirm it separately."],
    ["no name, although the order has one", agreed, { name: "", confirmed: true }, "Hei! Varauksesi on vahvistettu: Mustikka 5 l, torstai 12.8. klo 20.00 mennessä, Kauppatori. Hinta 45 €."],
    ["a delivery, without the address", { ...home, finalTotalCents: null }, { confirmed: false }, "Hei Aino! Varauksesi on kirjattu: Mustikka 5 l, kotiinkuljetus torstaina 12.8. Marjojen hinta 45 €. Ilmoitamme kuljetusmaksun erikseen. Vahvistamme sen vielä erikseen."],
  ])("%s", (_case, values, { name = "Aino", confirmed }, expected) => {
    expect(newOrderReply(order({ ...values, customerName: "Saved Person" }), { name, confirmed, today: "2027-08-10" })).toBe(expected);
  });

  it.each([
    ["in Finnish", agreed, "Vahvistamme sen vielä erikseen. Tiedot löydät täältä: [linkki]"],
    ["in English", { ...agreed, ...en }, "We will confirm it separately. You can find the details here: [linkki]"],
  ])("ends with the order's page, in the words of the ready messages (#1376), %s", (_case, values, end) => {
    expect(newOrderReply(order(values), { name: "Aino", confirmed: false, today: "2027-08-10", withLink: true })).toMatch(new RegExp(`${end.replace(/[.[\]]/g, "\\$&")}$`));
  });
});

describe("the ready texts of the inbox (#1204)", () => {
  const fi = { language: "fi", name: "Aino", pickup: { name: "Kauppatori", address: "Pori", time: "20:00" } } as const;
  const en = { ...fi, language: "en" } as const;
  it.each([
    ["we call", "WE_CALL", fi, "Hei Aino! Kiitos viestistä. Soitamme sinulle vielä tänään."],
    ["we call, in English", "WE_CALL", en, "Hello Aino! Thank you for the message. We will call you today."],
    ["pickup", "PICKUP", fi, "Hei Aino! Noutopaikka: Kauppatori, Pori. Nouto klo 20.00 mennessä. Kerro myyjälle varausnumerosi."],
    ["pickup, in English", "PICKUP", en, "Hello Aino! Pickup place: Kauppatori, Pori. Pick up by 20:00. Tell the seller your reservation number."],
    ["pickup without an address", "PICKUP", { ...fi, pickup: { ...fi.pickup, address: "" } }, "Hei Aino! Noutopaikka: Kauppatori. Nouto klo 20.00 mennessä. Kerro myyjälle varausnumerosi."],
    ["pickup without a place", "PICKUP", { ...fi, pickup: { ...fi.pickup, name: " " } }, "Hei Aino! Noutopaikka: [paikka]. Nouto klo 20.00 mennessä. Kerro myyjälle varausnumerosi."],
    ["pickup without a place, in English", "PICKUP", { ...en, pickup: { ...en.pickup, name: "" } }, "Hello Aino! Pickup place: [place]. Pick up by 20:00. Tell the seller your reservation number."],
    ["cancelled", "CANCELLED", fi, "Hei Aino! Varauksesi on nyt peruttu. Tervetuloa uudelleen!"],
    ["cancelled, in English", "CANCELLED", en, "Hello Aino! Your reservation is now cancelled. Welcome back another time!"],
    ["a visitor without a name", "WE_CALL", { ...fi, name: "" }, "Hei! Kiitos viestistä. Soitamme sinulle vielä tänään."],
    ["a visitor without a name, in English", "WE_CALL", { ...en, name: "" }, "Hello! Thank you for the message. We will call you today."],
  ] as const)("%s", (_case, key, facts, expected) => {
    expect(readyText(key, facts)).toBe(expected);
  });

  it("finds the first blank of its own, and no other brackets", () => {
    expect(blankIn("Pick up at [place] or [paikka].")).toBe("[place]");
    expect(blankIn("Noutopaikka: [torilla] (ks. [linkki]).")).toBeUndefined();
  });
});
