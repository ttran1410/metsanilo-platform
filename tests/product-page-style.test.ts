import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it } from "vitest";

const css = ["settings/settings.css", "products/products.css"].map((file) => readFileSync(`src/app/admin/${file}`, "utf8")).join("\n");
let window: Window;
afterEach(() => window.happyDOM.close());

function pageStyle(width: number, banner: string) {
  window = new Window({ width, height: 844 });
  window.document.head.innerHTML = `<style>${css}</style>`;
  window.document.body.innerHTML = `<main class="ui-settings ui-product-page">${banner}<div class="ui-settings-body"></div></main>`;
  return window.getComputedStyle(window.document.querySelector("main")!);
}
const refused = '<div class="ui-settings-banner"><p>Not saved.</p></div>';

describe("product page after a refused save", () => {
  it("stays as wide as the phone (#952)", () => {
    // A column that wraps grows to its longest line, and the fields leave the screen.
    const { flexDirection, flexWrap } = pageStyle(390, refused);
    expect([flexDirection, flexWrap]).toEqual(["column", "nowrap"]);
  });

  it("puts the message on a line of its own on a desktop", () => {
    expect(pageStyle(1440, refused).flexWrap).toBe("wrap");
    expect(pageStyle(1440, "").flexWrap).toBe("nowrap");
  });
});

/** happy-dom has no layout and skips container queries, so the width of the table's card is given here. */
function sectionsAndPackages(width: number, menu: "open" | "collapsed", card: number) {
  window = new Window({ width, height: 1024 });
  window.document.head.innerHTML = `<style>${css.replace(/@container ui-packages \(max-width: (\d+)px\)/g, (_, most) => `@media (${card <= Number(most) ? "min" : "max"}-width: 1px)`)}</style>`;
  window.document.body.innerHTML = `<div class="admin-app"><aside class="ui-menu"${menu === "collapsed" ? " data-collapsed" : ""}></aside>
    <main class="ui-settings ui-product-page"><nav class="ui-settings-nav"></nav><div class="ui-settings-body">
      <div class="ui-product-table"><table class="ui-product-packages"><tbody><tr><th>10 litres</th><td>10 L</td><td>65 €</td><td>Default</td><td>Edit</td></tr></tbody></table></div>
    </div></main></div>`;
  const style = (selector: string) => window.getComputedStyle(window.document.querySelector(selector)!);
  return { sections: style("nav").width === "100%" ? "top" : "side", volume: style("td").display === "none" ? "hidden" : "shown", scrolls: style(".ui-product-table").overflowX };
}

describe("product page on a tablet (#1231)", () => {
  it.each([[768, "open", 520], [911, "open", 663], [640, "collapsed", 536], [767, "collapsed", 663]] as const)("puts the sections above the cards at %i px with the menu %s", (width, menu, card) => {
    expect(sectionsAndPackages(width, menu, card)).toEqual({ sections: "top", volume: "shown", scrolls: "auto" });
  });

  it.each([[768, "collapsed", 454], [912, "open", 454], [1100, "open", 358]] as const)("leaves out the volume in a narrow table at %i px with the menu %s", (width, menu, card) => {
    expect(sectionsAndPackages(width, menu, card)).toEqual({ sections: "side", volume: "hidden", scrolls: "auto" });
  });

  it.each([[1280, "open", 538], [1280, "collapsed", 682]] as const)("keeps its look on a laptop of %i px with the menu %s", (width, menu, card) => {
    expect(sectionsAndPackages(width, menu, card)).toMatchObject({ sections: "side", volume: "shown" });
  });

  it("keeps the hidden heading of the actions inside a table that scrolls", () => {
    // It is positioned, so without this it would stick out of the table and widen the page.
    sectionsAndPackages(912, "open", 454);
    expect(window.getComputedStyle(window.document.querySelector(".ui-product-table")!).position).toBe("relative");
  });
});
