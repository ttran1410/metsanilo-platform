import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReservationDatePicker } from "@/app/[locale]/_looks/classic/reservation-date-picker";
import { addCalendarDays, calendarMonthWeeks } from "@/lib/calendar-date";

const consecutive = (start: string, count: number) => Array.from({ length: count }, (_, day) => addCalendarDays(start, day));
const render = (dates: string[], selectedDate = dates[0], locale: "fi" | "en" = "en") =>
  renderToStaticMarkup(<ReservationDatePicker locale={locale} label="Date" dates={dates} selectedDate={selectedDate} onSelect={() => {}} />);
const radios = (html: string) => (html.match(/<input [^>]*name="fulfillmentDate"[^>]*>/g) ?? []).map((input) => ({
  value: input.match(/value="([^"]+)"/)![1],
  checked: input.includes('checked=""'),
}));
const radioValues = (html: string) => radios(html).map((radio) => radio.value);
const checkedValue = (html: string) => radios(html).find((radio) => radio.checked)?.value;
const navDisabled = (html: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*aria-label="${label}"`).test(html);

describe("reservation date picker", () => {
  it("keeps quick-select chips for seven dates", () => {
    const dates = consecutive("2099-08-13", 7);
    const html = render(dates);
    expect(html).toContain("date-chip-grid");
    expect(html).not.toContain("date-calendar");
    expect(radioValues(html)).toEqual(dates);
  });

  it("switches to a calendar at eight dates, opening on the selected date's month", () => {
    const dates = consecutive("2099-08-13", 8);
    const html = render(dates, "2099-08-20");
    expect(html).not.toContain("date-chip");
    expect(html).toContain("August 2099");
    expect(radioValues(html)).toEqual(dates);
    expect(checkedValue(html)).toBe("2099-08-20");
    expect(navDisabled(html, "Previous month")).toBe(true);
    expect(navDisabled(html, "Next month")).toBe(true);
  });

  it("makes the last of fifteen dates across a month boundary reachable in the following month", () => {
    const dates = consecutive("2099-08-25", 15); // 25 Aug – 8 Sep
    const august = render(dates);
    expect(radioValues(august)).toEqual(consecutive("2099-08-25", 7));
    expect(navDisabled(august, "Previous month")).toBe(true);
    expect(navDisabled(august, "Next month")).toBe(false);

    const september = render(dates, "2099-09-08");
    expect(september).toContain("September 2099");
    expect(radioValues(september)).toEqual(consecutive("2099-09-01", 8));
    expect(checkedValue(september)).toBe("2099-09-08");
    expect(navDisabled(september, "Previous month")).toBe(false);
    expect(navDisabled(september, "Next month")).toBe(true);
  });

  it("renders unavailable days in the month as disabled, without a radio", () => {
    const dates = ["2099-08-03", "2099-08-05", ...consecutive("2099-08-10", 7)];
    const html = render(dates, "2099-08-05", "fi");
    expect(radioValues(html)).toEqual(dates);
    expect(html).not.toContain('value="2099-08-04"');
    expect(html).toContain("ei varattavissa");
    expect(html).toContain("elokuu 2099");
  });

  it("lays months out in Monday-first weeks", () => {
    // 1 December 2026 is a Tuesday; 1 February 2027 is a Monday and the month has exactly 28 days.
    const december = calendarMonthWeeks("2026-12");
    expect(december[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(december.flat().filter(Boolean)).toHaveLength(31);
    expect(december.at(-1)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", null, null, null]);
    const february = calendarMonthWeeks("2027-02");
    expect(february).toHaveLength(4);
    expect(february[0][0]).toBe("2027-02-01");
  });
});
