import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterAll, expect, it } from "vitest";
import { STOREFRONT_THEME_KEYS } from "@/domain/storefront-themes";

const window = new Window();
window.document.head.innerHTML = `<style>${readFileSync("src/app/globals.css", "utf8").replace('@import "tailwindcss";', "")}</style>`;
afterAll(() => window.happyDOM.close());

function contrastWithWhite(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05);
}

/** White text stands on these. Midnight spruce and Arctic mist had light colours there. */
it.each(STOREFRONT_THEME_KEYS)("keeps white text readable on filled areas in %s", (theme) => {
  window.document.body.innerHTML = `<main class="storefront" data-theme="${theme}"><section class="storefront-hero"></section><button class="btn"></button><div class="reservation-summary-bar"></div><section class="info-cta"></section><div class="harvest-seal"></div></main>`;
  for (const element of window.document.querySelectorAll("main > *")) {
    const { backgroundColor } = window.getComputedStyle(element);
    expect(backgroundColor, element.className).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastWithWhite(backgroundColor), element.className).toBeGreaterThanOrEqual(4.5);
  }
});
