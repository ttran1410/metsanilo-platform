import { expect, type Locator } from "@playwright/test";

/** Presses a day (YYYY-MM-DD) in the calendar of a form. It may open on an earlier or a later month. */
export async function pressDay(form: Locator, day: string) {
  const button = form.locator(`[data-day="${day}"]`);
  const shown = form.locator("[data-day]").first();
  await expect(async () => {
    const first = (await shown.getAttribute("data-day"))!;
    if (await button.isHidden())
      await form.getByRole("button", { name: day < first ? /^Earlier month/ : /^Later month/ }).click();
    await expect(button).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 20_000, intervals: [0] });
  await button.click();
}
