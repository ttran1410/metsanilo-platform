import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";

/**
 * Loads the real stylesheet. happy-dom scores each `:is()` branch on its own, while browsers use the most
 * specific one, so only the input case caught #904 here. Check select and textarea in a browser.
 */
const window = new Window();
window.document.head.innerHTML = `<style>${readFileSync("src/app/globals.css", "utf8").replace('@import "tailwindcss";', "")}</style>`;
afterAll(() => window.happyDOM.close());

function colors(control: string) {
  window.document.body.innerHTML = `<div class="admin-app"><label class="field">${control}</label></div>`;
  const style = window.getComputedStyle(window.document.querySelector("input, select, textarea")!);
  return { border: style.borderTopColor, background: style.backgroundColor };
}

describe("admin form control colours", () => {
  it.each(["input", "select", "textarea"])("shows the error border and background on an invalid %s only", (tag) => {
    expect(colors(`<${tag} aria-invalid="true"></${tag}>`)).toEqual({ border: "#b42318", background: "#fff7f8" });
    expect(colors(`<${tag} aria-invalid="false"></${tag}>`)).toEqual({ border: "#c8d2ca", background: "#fffefa" });
  });
});
