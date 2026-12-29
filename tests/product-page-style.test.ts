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
