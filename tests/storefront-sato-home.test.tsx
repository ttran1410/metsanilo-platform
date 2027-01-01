import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/fi", useSearchParams: () => new URLSearchParams() }));

import { HomePage } from "@/app/[locale]/_looks/sato/home-page";
import { ReservePage } from "@/app/[locale]/_looks/sato/reserve-page";
import { NotFoundPage } from "@/app/[locale]/_looks/sato/not-found-page";
import { nextBucketDay, type HomeProduct } from "@/app/[locale]/_shop/catalog";
import type { HomeData } from "@/app/[locale]/_shop/load";

const size = (litres: number, euros: number) => ({ id: `s${litres}`, label: `${litres} l`, volumeMl: litres * 1000, priceCents: euros * 100, isDefault: false });
const day = (date: string, litres: number, soldOut = false) => ({ date, remainingMl: litres * 1000, acceptsOrders: true, soldOut });
const berry = (id: string, more: Partial<HomeProduct> = {}): HomeProduct => ({ id, name: `Marja-${id}`, description: "", media: [], reservable: true, availableFrom: "2027-07-01", availableThrough: "2027-08-31", packages: [size(10, 47), size(5, 25)], dates: [day("2027-07-22", 40)], ...more });

function draw(products: HomeProduct[], more: Partial<HomeData> = {}, shop: Partial<HomeData["shop"]> = {}) {
  const html = renderToStaticMarkup(createElement(HomePage, {
    locale: "fi", theme: "forest-harvest", today: "2027-07-20", paused: false, products, nextPickup: undefined, nextBucketDay: nextBucketDay(products), pickupName: "Porin tori", highlights: undefined,
    shop: { contactPhone: "+358401234567", contactEmail: "shop@example.test", howItWorksVisible: true, reviewsVisible: true, aboutUsVisible: true, ...shop }, ...more,
  } as ComponentProps<typeof HomePage>)).replaceAll("\u00a0", " ");
  const card = (id: string) => html.split('<li class="sato-berry').find((part) => part.includes(`<h3>Marja-${id}</h3>`))!.split("</h3>")[1].split("sato-clean")[0];
  return { html, card, links: [...html.matchAll(/href="(\/fi\/reserve\?[^"]+)"/g)].map(([, href]) => href.replaceAll("&amp;", "&")) };
}

it("links every size straight to its reservation, the 10 l bucket first", () => {
  const { links, html, card } = draw([berry("a")]);
  expect(links).toEqual(["/fi/reserve?product=a&package=s10", "/fi/reserve?product=a&package=s5"]);
  expect(card("a")).toContain("Paras hinta / l");
  expect(html).toContain("to 22.7., Porin tori");
});

it("shows a size without a day as full, and does not link it", () => {
  const { links, card } = draw([berry("a", { dates: [day("2027-07-22", 7)] })]);
  expect(links).toEqual(["/fi/reserve?product=a&package=s5"]);
  expect(card("a")).toContain("Täynnä");
});

it("says why a berry cannot be reserved, without links", () => {
  const { links, card, html } = draw([
    berry("full", { dates: [day("2027-07-22", 0, true)] }), berry("later", { availableFrom: "2027-08-05", dates: [] }), berry("none", { dates: [] }), berry("ask", { reservable: false }),
  ]);
  expect(links).toEqual([]);
  expect(card("full")).toContain("Kaikki päivät on varattu.");
  expect(card("later")).toContain("Sato alkaa 5.8.");
  expect(card("none")).toContain("Uusia päiviä tulee sadon mukaan.");
  expect(card("ask")).toContain('href="sms:+358401234567"');
  expect(html).toContain("Ei noutopäivää saatavilla");
});

it("says that reservations are paused for a berry whose harvest is, with its prices and no way to reserve or wait (#1463)", () => {
  const { links, card, html } = draw([berry("a", { harvestPaused: true, dates: [] }), berry("b")], { waitingList: true });
  expect(card("a")).toMatch(/47 €.*25 €/);
  expect(html.split("<h3>Marja-a</h3>")[0].split('<span class="sato-badge">')[1]).toMatch(/^Varaukset tauolla</);
  expect(card("a")).not.toMatch(/Uusia päiviä|href=/);
  expect(links).toEqual(["/fi/reserve?product=b&package=s10", "/fi/reserve?product=b&package=s5"]);
});

it("sells a harvest in advance: price, Reserve and the day it starts (#1449)", () => {
  const advance = { availableFrom: "2027-08-05", dates: [day("2027-08-06", 40)] };
  const { links, card, html } = draw([berry("soon", advance), berry("ask", { ...advance, reservable: false })]);
  expect(links).toEqual(["/fi/reserve?product=soon&package=s10", "/fi/reserve?product=soon&package=s5"]);
  expect(card("soon")).toContain("47 €");
  expect(card("soon")).toContain("Varaa");
  expect(card("soon")).toContain("Sato alkaa 5.8.");
  expect(card("ask")).toContain("Sato alkaa 5.8.");
  expect(card("ask")).toContain('href="sms:+358401234567"');
  expect(html).not.toContain("Tulossa");
});

it("says full for a harvest sold in advance without a free day, with the day it starts (#1475)", () => {
  const { links, card, html } = draw([berry("a", { availableFrom: "2027-08-05", dates: [day("2027-08-06", 0, true)] })], { waitingList: true });
  expect(html).toContain('<span class="sato-badge">Täynnä<');
  expect(card("a")).toContain("Sato alkaa 5.8.");
  expect(card("a")).toContain("Ilmoita minulle, kun päivä vapautuu");
  expect(links).toEqual(["/fi/reserve?product=a&package=s10"]);
  expect(html).not.toContain("Tulossa");
});

it("keeps berries and prices while the web shop is paused, with the phone first and no way to reserve", () => {
  const { links, html, card } = draw([berry("a")], { paused: true });
  expect(links).toEqual([]);
  expect(card("a")).toContain("47 €");
  expect(html.indexOf("Verkkovaraukset ovat tauolla")).toBeLessThan(html.indexOf("<h1"));
  expect(html).not.toContain('class="sato-button" href="#catalog"');
});

it("says at the top that the season has ended, and keeps the berries as information", () => {
  const { links, html, card } = draw([berry("a", { seasonEnded: true }), berry("never-started", { availableFrom: "2027-08-05", dates: [] })], { seasonOver: true });
  expect(links).toEqual([]);
  expect(html.indexOf("Kausi on päättynyt")).toBeLessThan(html.indexOf("<h1"));
  expect(html).toContain("Mitä myimme");
  expect(card("a")).not.toContain("47 €");
  expect(html.match(/Kausi päättynyt/g)).toHaveLength(2);
  expect(html).not.toMatch(/Seuraava nouto|Näin varaat|class="sato-button" href="#catalog"/);
  // Nothing is left to show when every berry is hidden after its season.
  expect(draw([], { seasonOver: true }).html).not.toMatch(/Mitä myimme|#catalog|id="catalog"/);
  // A pause is what matters now.
  expect(draw([berry("a")], { seasonOver: true, paused: true }).html).not.toContain("Kausi on päättynyt");
});

it("asks to call on the reservation page in place of the steps, after the season and during a pause", () => {
  const reservation = { idempotencyKey: "key", locale: "fi", products: [berry("a")], today: "2027-07-20", usualCity: "", country: "FI", pickup: { name: "Porin tori", address: "", instructions: "", time: "" }, contact: { phone: "", email: "", hours: "" }, paymentMethods: [] };
  const page = (more: object) => renderToStaticMarkup(createElement(ReservePage, { locale: "fi", theme: "forest-harvest", today: "2027-07-20", shop: { contactPhone: "+358401234567", contactEmail: "" }, reservation, seasonOver: false, ...more } as unknown as ComponentProps<typeof ReservePage>));
  expect(page({})).toContain("Vaihe");
  for (const [html, title] of [[page({ seasonOver: true }), "Kausi on päättynyt"], [page({ reservation: undefined }), "Verkkovaraukset ovat tauolla"], [page({ reservation: undefined, seasonOver: true }), "Verkkovaraukset ovat tauolla"]]) {
    expect(html).toContain(title);
    expect(html).toContain('href="tel:+358401234567"');
    expect(html).not.toMatch(/Vaihe|<form/);
  }
});

it("says how to reserve when there is no berry to show", () => {
  expect(draw([]).html).toContain("Vapaita päiviä ei ole juuri nyt. Soita tai laita viesti");
});

it("leaves out what the shop does not have or show", () => {
  const { html } = draw([berry("a")], {}, { contactPhone: "", contactEmail: "", reviewsVisible: false });
  expect(html).not.toMatch(/tel:|sms:|wa\.me|mailto:/);
  expect(html).not.toContain('href="/fi/reviews"');
  expect(html).toContain("/fi/tietosuoja");
});

it("says that a page does not exist, with the menu and the phone number, and also without the shop", () => {
  const shop = { contactPhone: "+358401234567", contactEmail: "", howItWorksVisible: true, reviewsVisible: false, aboutUsVisible: true } as HomeData["shop"];
  const page = (props: Partial<ComponentProps<typeof NotFoundPage>>) => renderToStaticMarkup(createElement(NotFoundPage, { theme: "forest-harvest", ...props }));
  const finnish = page({ shop, today: "2027-07-20" });
  for (const part of ["Sivua ei löytynyt", "Takaisin etusivulle", 'href="/fi/reserve"', 'href="tel:+358401234567"', "/fi/evasteet"]) expect(finnish).toContain(part);
  expect(page({ locale: "en", shop, today: "2027-07-20" })).toContain("We could not find that page");
  const alone = page({ locale: "en" });
  expect(alone).toContain('href="/en"');
  expect(alone).not.toMatch(/tel:|<nav/);
});

it("offers the waiting list on a berry whose days are all full, only when one can be waited for and the tick is on (#1196)", () => {
  const full = berry("full", { dates: [day("2027-07-22", 0, true)] });
  const marked = berry("marked", { dates: [{ ...day("2027-07-22", 30, true), acceptsOrders: false, markedSoldOut: true }] });
  const on = draw([full, marked], { waitingList: true });
  expect(on.card("full")).toContain("Ilmoita minulle, kun päivä vapautuu");
  expect(on.links).toEqual(["/fi/reserve?product=full&package=s10"]);
  expect(on.card("marked")).not.toContain("Ilmoita minulle");
  expect(draw([full]).card("full")).not.toContain("Ilmoita minulle");
});

it("offers any new day on a berry that is coming or has no free day, with the full day's link below it (#1209)", () => {
  const wants = (coming: boolean) => ({ newDays: { window: "harvest:a", coming } });
  const full = berry("full", { dates: [day("2027-07-22", 0, true)], ...wants(false) });
  const later = berry("later", { availableFrom: "2027-08-05", dates: [], ...wants(true) });
  const on = draw([full, later, berry("five", { dates: [day("2027-07-22", 7)], ...wants(false) }), berry("ask", { reservable: false, dates: [], ...wants(false) })], { waitingList: true });
  expect(on.links).toEqual(["/fi/reserve?product=full&package=s10&wait=new", "/fi/reserve?product=full&package=s10", "/fi/reserve?product=later&package=s10&wait=new", "/fi/reserve?product=five&package=s5"]);
  expect(on.card("full")).toContain("Ilmoita minulle, kun uusia päiviä tulee");
  expect(on.card("later")).toContain("Ilmoita minulle, kun sato alkaa");
  expect(draw([full, later]).links).toEqual([]);
  expect(draw([full, later], { waitingList: true, seasonOver: true }).links).toEqual([]);
});
