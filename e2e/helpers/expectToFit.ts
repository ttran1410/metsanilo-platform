import { expect, type Page } from "@playwright/test";
import { onPhone, screens } from "@data/screens";

/** Made to scroll sideways: rows of tabs and days, wide charts and tables. A new one must be added here on purpose. */
const SCROLLS_SIDEWAYS = [
  ".ui-list-views",
  ".ui-storefront-tabs",
  ".ui-report-tabs",
  ".ui-report-chart",
  ".ui-avail-card",
  ".ui-avail-chips",
  ".ui-choices-days",
  ".ui-seasons-list",
  ".ui-product-table",
].join();

/**
 * Opens a page and checks it on every size of this kind of device. One visit for all sizes, because opening each page
 * again would be slow.
 */
export async function expectToFit(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // What is measured is the page with its data, not its loading state, and not a sign-in page it was sent to.
  await expect(page.getByText(/^Loading /).or(page.locator("[aria-busy=true], [data-loading]"))).toHaveCount(
    0,
  );
  expect(new URL(page.url()).pathname).toBe(path);

  const { smallPhone, phone, tablet, smallLaptop, laptop, desktop } = screens;
  for (const size of onPhone(page) ? [phone, smallPhone, tablet] : [laptop, smallLaptop, desktop]) {
    await page.setViewportSize(size);
    await expect
      .poll(() => page.evaluate(doesNotFit, { width: size.width, scrollsSideways: SCROLLS_SIDEWAYS }), {
        message: `${path} does not fit a screen of ${size.width} px`,
      })
      .toEqual([]);
  }
}

/**
 * What a person cannot reach without scrolling sideways. The width of the whole page is not enough: a page can cut off
 * what is too wide, and a phone zooms out to show it. Runs in the browser, so it can use nothing from this file.
 */
function doesNotFit({ width, scrollsSideways }: { width: number; scrollsSideways: string }) {
  const slack = 4; // A few pixels of empty edge are cut off without anybody noticing.
  const name = (element: Element) =>
    `${element.tagName.toLowerCase()}.${element.classList[0] ?? ""} "${(element.textContent ?? "").trim().slice(0, 40)}"`;
  const visible = [...document.body.querySelectorAll("*")].filter(
    (element) => element.checkVisibility() && !element.closest(scrollsSideways),
  );
  const outside = visible.filter((element) => {
    if (!element.matches("h1, h2, h3, p, a, button, input, select, textarea, label, img, td, th, li, strong"))
      return false;
    const { left, right, width: wide } = element.getBoundingClientRect();
    // One pixel wide: a text that only screen readers get.
    return wide > 1 && (right > width + slack || left < -slack);
  });
  const scrolling = visible.filter(
    (element) =>
      element.scrollWidth > element.clientWidth + slack &&
      ["auto", "scroll"].includes(getComputedStyle(element).overflowX) &&
      !element.matches("input, textarea, select"),
  );
  const page = document.documentElement.scrollWidth;
  return [
    ...(page > width ? [`the page is ${page} px wide`] : []),
    ...outside.map((element) => `outside the screen: ${name(element)}`),
    ...scrolling.map((element) => `scrolls sideways: ${name(element)}`),
  ].slice(0, 10);
}
