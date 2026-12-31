import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { storefrontLook } from "@/domain/storefront-looks";

/** The approved sizes and contrast (docs/design/storefront/rules.md): most customers are older. */
const css = readFileSync("src/app/[locale]/_looks/sato/sato.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function contrast(one: string, other: string) {
  const [light, dark] = [one, other].map((color) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255).map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

describe.each(storefrontLook("sato").themes.map(({ key }) => key))("Sato in %s", (theme) => {
  const block = css.match(new RegExp(`\\.sato\\[data-theme="${theme}"\\] \\{([^}]*)\\}`))![1];
  const colors = Object.fromEntries([...block.matchAll(/--sato-([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]));

  it.each([
    ["ink", "page"], ["ink", "surface"], ["ink", "muted"], ["quiet", "page"], ["quiet", "surface"], ["quiet", "muted"], ["brand", "page"], ["brand", "surface"], ["brand", "muted"],
    ["error", "page"], ["error", "muted"], ["on-button", "button"], ["on-accent", "accent"], ["on-footer", "footer"], ["star", "page"], ["star", "surface"],
  ])("has readable %s on %s", (text, behind) => {
    expect(contrast(colors[text], colors[behind])).toBeGreaterThanOrEqual(4.5);
  });

  it("shows where a field and a button end", () => {
    for (const behind of ["page", "surface"]) expect(contrast(colors.edge, colors[behind])).toBeGreaterThanOrEqual(3);
  });
});

it("has no text under 17 px, and only sizes that follow the browser's", () => {
  const sizes = [...css.matchAll(/(?:font-size|--sato-small|--phone-small|--phone-text): ([^;}]+)|font: (?:\d+ )?([^\s/]+)/g)].map(([, size, short]) => size ?? short);
  expect(sizes.length).toBeGreaterThan(40);
  for (const size of sizes.filter((item) => !item.startsWith("var("))) {
    // "min(1.875rem, 8.4vw)": the reservation number stays on one line on the smallest phone.
    expect(size).toMatch(/^(min\()?[\d.]+rem(, [\d.]+vw\))?$/);
    expect(parseFloat(size.replace("min(", ""))).toBeGreaterThanOrEqual(1.0625);
  }
});
