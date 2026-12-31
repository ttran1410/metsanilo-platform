import { describe, expect, it } from "vitest";
import { orderMessage, waitingMessage, type MessageMoment, type MessageOrder, type MessagePlace } from "@/domain/order-message";

const order = (values: Partial<MessageOrder> = {}): MessageOrder => ({
  locale: "fi", customerName: "Aino Maria Korhonen", productNameFi: "Mustikka", productNameEn: "Blueberry", volumeMl: 10_000, fulfillmentDate: "2027-08-12",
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
