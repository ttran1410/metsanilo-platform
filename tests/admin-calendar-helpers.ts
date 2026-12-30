import { act } from "react";
import { expect } from "vitest";

/** The calendar with this name; the last one, so a dialog on top comes before the one below it. */
export function calendar(label: string) {
  const found = [...document.querySelectorAll<HTMLElement>('.ui-calendar[role="group"]')].findLast((item) => item.getAttribute("aria-label") === label);
  expect(found, label).toBeDefined();
  return found!;
}
export const dayIn = (scope: HTMLElement, date: string) => scope.querySelector<HTMLButtonElement>(`[data-day="${date}"]`);
export const chosenIn = (scope: HTMLElement) => scope.querySelector(".ui-calendar-head strong")!.textContent;
/** The line below the days. */
export const saidIn = (scope: HTMLElement) => scope.querySelector("[role=status]")!.textContent;
export const press = (button: HTMLElement) => act(async () => button.click());

/** Turns to the day's month and presses it. */
export async function pressDays(label: string, ...dates: string[]) {
  for (const date of dates) {
    for (let turns = 0; turns < 40 && !dayIn(calendar(label), date); turns += 1) {
      const later = calendar(label).querySelector<HTMLElement>("[data-day]")!.dataset.day! < date;
      await press(calendar(label).querySelector<HTMLElement>(`[aria-label^="${later ? "Later" : "Earlier"} month"]`)!);
    }
    expect(dayIn(calendar(label), date), date).not.toBeNull();
    await press(dayIn(calendar(label), date)!);
  }
}
