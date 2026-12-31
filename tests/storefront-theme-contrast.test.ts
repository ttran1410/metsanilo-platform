import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";
import { storefrontLook } from "@/domain/storefront-looks";

const THEMES = storefrontLook("classic").themes.map(({ key }) => key);

// happy-dom drops the rule after an at-rule it does not know, so the lines for Tailwind go.
const classic = (file: string) => readFileSync(`src/app/[locale]/_looks/classic/${file}`, "utf8").replace('@reference "tailwindcss";', "");
const window = new Window();
window.document.head.innerHTML = `<style>${readFileSync("src/app/globals.css", "utf8").replace('@import "tailwindcss";', "")}${classic("themes.css")}${classic("classic.css")}</style>`;
afterAll(() => window.happyDOM.close());

type Rgb = number[];

/** Reads a computed colour, and puts it on what is behind it. */
function resolve(color: string, behind: Rgb): Rgb {
  const value = color.trim();
  if (value === "transparent") return behind;
  if (value === "white") return [255, 255, 255];
  if (/^#[0-9a-f]{6}$/.test(value)) return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  const rgb = value.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/);
  if (rgb) return fade(rgb.slice(1, 4).map(Number), Number(rgb[4]) / 100, behind);
  throw new Error(`Cannot read the colour ${value}`);
}

const fade = (color: Rgb, opacity: number, behind: Rgb) => color.map((part, at) => part * opacity + behind[at] * (1 - opacity));

function contrast(one: Rgb, other: Rgb) {
  const [light, dark] = [one, other].map((color) => {
    const [red, green, blue] = color.map((part) => part / 255).map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** White text stands on these. Midnight spruce and Arctic mist had light colours there. */
it.each(THEMES)("keeps white text readable on filled areas in %s", (theme) => {
  window.document.body.innerHTML = `<main class="storefront" data-theme="${theme}"><section class="storefront-hero"></section><button class="btn"></button><div class="reservation-summary-bar"></div><section class="info-cta"></section><div class="harvest-seal"></div></main>`;
  for (const element of window.document.querySelectorAll("main > *")) {
    const { backgroundColor } = window.getComputedStyle(element);
    expect(contrast([255, 255, 255], resolve(backgroundColor, [])), element.className).toBeGreaterThanOrEqual(4.5);
  }
});

/** The contrast of the marked element as it is drawn: every background and opacity above it counts. */
function drawnContrast(theme: string, html: string) {
  window.document.body.innerHTML = `<main class="storefront" data-theme="${theme}">${html}</main>`;
  const target = window.document.querySelector("[data-text]")!;
  // happy-dom silently falls back to the inherited colour when it cannot compute a value.
  for (const name of ["--store-placeholder", "--store-footer-note"]) expect(window.getComputedStyle(target).getPropertyValue(name), name).not.toContain("color-mix");
  const path = [];
  for (let element: typeof target | null = target; element && element.tagName !== "BODY"; element = element.parentElement) path.unshift(element);
  let behind: Rgb = [255, 255, 255];
  let text: Rgb = [];
  const groups: { opacity: number; behind: Rgb }[] = [];
  for (const element of path) {
    const style = window.getComputedStyle(element);
    if (style.opacity && Number(style.opacity) < 1) groups.push({ opacity: Number(style.opacity), behind });
    const background = style.backgroundColor;
    if (background) behind = resolve(background, behind);
    if (element === target) text = resolve(style.color, behind);
  }
  for (const group of groups.reverse()) {
    text = fade(text, group.opacity, group.behind);
    behind = fade(behind, group.opacity, group.behind);
  }
  return contrast(text, behind);
}

const READABLE_TEXT = {
  "active menu link": `<nav class="storefront-nav-links"><a class="nav-link-active" data-text></a></nav>`,
  "small heading": `<p class="eyebrow" data-text></p>`,
  "small heading on a muted area": `<div style="background-color: var(--store-surface-muted)"><p class="eyebrow" data-text></p></div>`,
  "small heading in the hero": `<section class="storefront-hero"><div class="hero-copy"><p class="eyebrow" data-text></p></div></section>`,
  "fact in the hero": `<section class="storefront-hero"><span class="highlight-chip"><span data-text></span></span></section>`,
  "next pickup in the hero": `<section class="storefront-hero"><span class="highlight-chip highlight-chip-availability" data-text></span></section>`,
  "available badge": `<span class="availability-badge" data-text></span>`,
  "unavailable badge": `<span class="availability-badge unavailable" data-text></span>`,
  "choose a package": `<div class="package-card"><span class="package-action" data-text></span></div>`,
  "size of an unavailable package": `<div class="package-card package-card-unavailable"><small data-text></small></div>`,
  "price of an unavailable package": `<div class="package-card package-card-unavailable"><strong class="package-price" data-text></strong></div>`,
  "status of an unavailable package": `<div class="package-card package-card-unavailable"><span class="package-status" data-text></span></div>`,
  "name of an unavailable product": `<label class="reserve-product-card unavailable"><span class="reserve-product-card-copy"><strong data-text></strong></span></label>`,
  "description of an unavailable product": `<label class="reserve-product-card unavailable"><span class="reserve-product-card-copy"><small data-text></small></span></label>`,
  "badge of an unavailable product": `<label class="reserve-product-card unavailable"><span class="availability-badge reserve-product-status unavailable" data-text></span></label>`,
  "package price when reserving": `<label class="selection-card package-selection-card"><strong class="selection-price" data-text></strong></label>`,
  "name of an unavailable package when reserving": `<label class="selection-card package-selection-card unavailable"><span class="selection-card-copy"><strong data-text></strong></span></label>`,
  "size of an unavailable package when reserving": `<label class="selection-card package-selection-card unavailable"><span class="selection-card-copy"><small data-text></small></span></label>`,
  "status of an unavailable package when reserving": `<label class="selection-card package-selection-card unavailable"><span class="selection-card-copy"><span class="selection-card-status" data-text></span></span></label>`,
  "price of an unavailable package when reserving": `<label class="selection-card package-selection-card unavailable"><strong class="selection-price" data-text></strong></label>`,
  "error under a field": `<div class="reserve-product-card"><label class="field field-invalid"><small class="field-error-message" data-text></small></label></div>`,
  "label in the summary bar": `<div class="reservation-summary-bar"><span class="summary-kicker" data-text></span></div>`,
  "small print in the footer": `<footer class="storefront-footer"><span class="footer-copy-note" data-text></span></footer>`,
};

describe.each(THEMES)("text in %s", (theme) => {
  it.each(Object.entries(READABLE_TEXT))("keeps the %s readable", (_name, html) => {
    expect(drawnContrast(theme, html)).toBeGreaterThanOrEqual(4.5);
  });

  // happy-dom does not compute ::placeholder, so this reads its colour from the variable the rule uses.
  it("keeps example text in fields readable", () => {
    expect(classic("classic.css")).toContain(".storefront :is(input, textarea)::placeholder { color: var(--store-placeholder); }");
    const ratio = drawnContrast(theme, `<div class="reserve-product-card"><span style="color: var(--store-placeholder)" data-text></span></div>`);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});
