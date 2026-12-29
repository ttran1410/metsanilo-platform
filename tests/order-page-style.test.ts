import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it } from "vitest";

const css = readFileSync("src/app/admin/orders/detail/order-page.css", "utf8");
let window: Window;
afterEach(() => window.happyDOM.close());

/** happy-dom wants every query in a comma list to match, browsers want one: a touch phone matches both. */
function addressLinkStyle(width: number, maxTouchPoints: number) {
  window = new Window({ width, height: 844, settings: { navigator: { maxTouchPoints } } });
  window.document.head.innerHTML = `<style>${css}</style>`;
  window.document.body.innerHTML = `<div class="ui-order-place"><a href="#">Pickup point, Testikatu 1</a></div>`;
  return window.getComputedStyle(window.document.querySelector("a")!);
}

describe("order page address link", () => {
  it("has a 44 px touch target on a phone (#946)", () => {
    // The smallest line is 16 px. The margin takes the padding back, so the text does not move.
    const { paddingTop, paddingBottom, marginTop, marginBottom } = addressLinkStyle(390, 5);
    expect([paddingTop, paddingBottom, marginTop, marginBottom]).toEqual(["14px", "14px", "-14px", "-14px"]);
  });

  it("stays a line of text on a desktop", () => {
    expect(addressLinkStyle(1440, 0).paddingTop).not.toBe("14px");
  });
});
