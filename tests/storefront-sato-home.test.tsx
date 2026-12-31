import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/fi", useSearchParams: () => new URLSearchParams() }));

import { HomePage } from "@/app/[locale]/_looks/sato/home-page";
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

it("keeps berries and prices while the web shop is paused, with the phone first and no way to reserve", () => {
  const { links, html, card } = draw([berry("a")], { paused: true });
  expect(links).toEqual([]);
  expect(card("a")).toContain("47 €");
  expect(html.indexOf("Verkkovaraukset ovat tauolla")).toBeLessThan(html.indexOf("<h1"));
  expect(html).not.toContain('class="sato-button" href="#catalog"');
});

it("leaves out what the shop does not have or show", () => {
  const { html } = draw([berry("a")], {}, { contactPhone: "", contactEmail: "", reviewsVisible: false });
  expect(html).not.toMatch(/tel:|sms:|wa\.me|mailto:/);
  expect(html).not.toContain('href="/fi/reviews"');
  expect(html).toContain("/fi/tietosuoja");
});
