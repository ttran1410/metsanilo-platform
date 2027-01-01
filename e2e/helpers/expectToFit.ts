import { expect, type Page } from "@playwright/test";
import { onPhone, screens } from "@data/screens";

/**
 * Opens a page and checks it on every size of this kind of device. One visit for all sizes, because opening each page
 * again would be slow.
 */
export async function expectToFit(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  const { smallPhone, phone, tablet, laptop, desktop } = screens;
  for (const size of onPhone(page) ? [phone, smallPhone, tablet] : [laptop, desktop]) {
    await page.setViewportSize(size);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(outsideTheScreen, size.width), {
        message: `${path} does not fit a screen of ${size.width} px`,
      })
      .toEqual([]);
  }
}

/**
 * What a person cannot reach without scrolling sideways. The width of the whole page is not enough: a page can cut off
 * what is too wide, and a phone zooms out to show it. A list or table with its own sideways scrolling is fine.
 * Runs in the browser, so it can use nothing from this file.
 */
function outsideTheScreen(width: number) {
  const scrollsByItself = (element: Element) => {
    for (let box = element.parentElement; box && box !== document.body; box = box.parentElement)
      if (["auto", "scroll"].includes(getComputedStyle(box).overflowX)) return true;
    return false;
  };
  const found = [
    ...document.querySelectorAll("h1, h2, h3, p, a, button, input, select, textarea, label, img"),
  ]
    .filter((element) => {
      const { left, right, width: wide } = element.getBoundingClientRect();
      // One pixel wide: a text that only screen readers get.
      return (
        wide > 1 && (right > width + 1 || left < -1) && element.checkVisibility() && !scrollsByItself(element)
      );
    })
    .map(
      (element) => `${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 40)}"`,
    );
  const page = document.documentElement.scrollWidth;
  return page > width ? [`the page is ${page} px wide`, ...found] : found;
}
