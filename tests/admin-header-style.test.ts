import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it } from "vitest";

const css = ["ui/admin-menu.css", "orders/detail/order-page.css", "settings/settings.css", "products/products.css"].map((file) => readFileSync(`src/app/admin/${file}`, "utf8")).join("\n");
const MENU = { open: 208, collapsed: 64, phone: 0 };
const PAGES = {
  settings: { back: "ui-header-back ui-header-back-phone", main: "ui-settings", save: true },
  product: { back: "ui-header-back", main: "ui-settings ui-product-page", save: true },
  order: { back: "ui-header-back", main: "ui-order-page ui-order-detail", save: false },
  seasons: { back: "", main: "ui-seasons", save: false },
};
let window: Window;
afterEach(() => window.happyDOM.close());

/** happy-dom has no layout and skips container queries, so the header's width is worked out here. */
function header(page: keyof typeof PAGES, width: number, menu: keyof typeof MENU, maxTouchPoints = 0) {
  const { back, main, save } = PAGES[page];
  const room = width - MENU[menu];
  window = new Window({ width, height: 1024, settings: { navigator: { maxTouchPoints } } });
  window.document.head.innerHTML = `<style>${css.replace(/@container ui-header \(max-width: (\d+)px\)/g, (_, most) => `@media (${room <= Number(most) ? "min" : "max"}-width: 1px)`)}</style>`;
  window.document.body.innerHTML = `<div class="admin-app">
    <aside class="ui-menu"${menu === "collapsed" ? " data-collapsed" : ""}></aside>
    <header class="ui-shell-header"><div class="ui-header-row">
      ${back && `<a class="${back}"></a>`}<h1 class="ui-header-title">Title</h1>
      <button class="ui-button ui-header-search"><span>Search</span><kbd>⌘K</kbd></button><a class="ui-header-count ui-header-bell"></a>
      <div class="ui-header-actions">${save ? '<div class="ui-settings-save"><p>6 changes not saved</p></div>' : "<button></button>"}</div>
    </div></header>
    <div class="ui-shell-content"><main class="${main}"></main></div></div>`;
  const style = (selector: string) => window.getComputedStyle(window.document.querySelector(selector)!);
  return {
    search: style(".ui-header-search").width,
    word: style(".ui-header-search > span").position === "absolute" ? "hidden" : "shown",
    bell: style(".ui-header-bell").display === "none" ? "hidden" : "shown",
  };
}
const whole = { search: "190px", word: "shown", bell: "shown" };
const icon = { search: "36px", word: "hidden", bell: "shown" };

describe("the header when it is short of room (#1228)", () => {
  it.each(["settings", "seasons", "order"] as const)("makes the search an icon on %s on a tablet with the menu open", (page) => {
    expect(header(page, 768, "open")).toEqual(icon);
  });

  it("keeps the icon of the search 44 px wide on a touch screen", () => {
    expect(header("settings", 768, "open", 5)).toEqual({ ...icon, search: "44px" });
  });

  it("leaves out the bell on a product, whose name needs the room", () => {
    expect(header("product", 768, "open")).toEqual({ ...icon, bell: "hidden" });
    expect(header("product", 768, "collapsed")).toEqual(icon);
  });

  it.each([["settings", 768, "collapsed"], ["seasons", 768, "collapsed"], ["settings", 1280, "open"], ["product", 1280, "open"], ["order", 1280, "open"]] as const)("keeps the whole search on %s at %i px with the menu %s", (page, width, menu) => {
    expect(header(page, width, menu)).toEqual(whole);
  });

  it("lets the count of changes make room before the title does", () => {
    header("settings", 768, "open");
    const style = (selector: string) => window.getComputedStyle(window.document.querySelector(selector)!);
    expect(Number(style(".ui-header-actions").flexShrink)).toBeGreaterThan(1);
    expect(style(".ui-settings-save p").whiteSpace).not.toBe("nowrap");
  });
});
