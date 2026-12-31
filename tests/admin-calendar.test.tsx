// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminCalendar } from "@/app/admin/ui/admin-calendar";
import { dayProblem, fitDays, noFreeDay, pressDay, wholeSeason, type CalendarLimits, type DateRange } from "@/app/admin/ui/calendar-limits";
import { calendar, chosenIn, dayIn, press, pressDays, saidIn } from "./admin-calendar-helpers";

const days = (startDate: string, endDate: string): DateRange => ({ startDate, endDate });
const NONE = days("", "");
const summer = { ...days("2027-07-01", "2027-10-16"), name: "Summer 2027" };
const lingonberry = { ...days("2027-08-17", "2027-09-10"), by: "Lingonberry is in Early autumn" };
const why = (day: string, limits: CalendarLimits, value = NONE) => dayProblem(day, value, limits)?.text ?? null;

describe("which days can be chosen (#1246)", () => {
  it("refuses the days around the season, and takes both its ends", () => {
    expect(["2027-06-30", "2027-07-01", "2027-10-16", "2027-10-20"].map((day) => why(day, { season: summer }))).toEqual([
      "30 June is before the season. Summer 2027 starts on 1 July.", null, null, "20 October is after the season. Summer 2027 ends on 16 October.",
    ]);
  });

  it("names the year only where two years meet", () => {
    const winter = { ...days("2027-12-20", "2028-02-29"), name: "Winter" };
    expect(why("2027-12-19", { season: winter })).toBe("19 December is before the season. Winter starts on 20 December.");
    expect(why("2028-03-01", { season: winter })).toBe("1 March is after the season. Winter ends on 29 February.");
    expect(why("2027-01-05", { season: { ...winter, startDate: "2028-01-10" } })).toBe("5 January 2027 is before the season. Winter starts on 10 January 2028.");
    expect(wholeSeason({ season: winter, taken: [{ ...days("2027-12-01", "2027-12-31"), by: "" }] })).toEqual(days("2028-01-01", "2028-02-29"));
  });

  it("refuses the days of another harvest, one day long too, and says whose they are", () => {
    const limits = { season: summer, taken: [lingonberry, { ...days("2027-10-05", "2027-10-05"), by: "Lingonberry is in Leftovers" }] };
    expect(["2027-08-16", "2027-08-17", "2027-09-10", "2027-09-11", "2027-10-05"].map((day) => why(day, limits))).toEqual([
      null, "17 August is taken. Lingonberry is in Early autumn on 17 Aug – 10 Sept.", "10 September is taken. Lingonberry is in Early autumn on 17 Aug – 10 Sept.", null, "5 October is taken. Lingonberry is in Leftovers on 5 Oct.",
    ]);
  });

  it("does not let a harvest jump over another one, from its first day or from its orders", () => {
    const limits = { season: summer, taken: [lingonberry] };
    const jump = "A harvest cannot jump over 17 Aug – 10 Sept. Lingonberry is in Early autumn then.";
    expect(why("2027-09-20", limits, days("2027-07-05", ""))).toBe(jump);
    expect(why("2027-08-16", limits, days("2027-07-05", ""))).toBeNull();
    // Before the first day it starts again, and with both days chosen it does too.
    expect(why("2027-07-10", limits, days("2027-09-20", ""))).toBeNull();
    expect(why("2027-09-20", limits, days("2027-07-05", "2027-07-10"))).toBeNull();
    expect(why("2027-09-20", { ...limits, kept: { first: "2027-07-05", last: "2027-07-06", of: "harvest" } })).toBe(jump);
    expect(why("2027-08-01", { ...limits, kept: { first: "2027-09-20", last: "2027-09-21", of: "harvest" } })).toBe(jump);
  });

  it("keeps the days with orders: a day before them moves the first day and a day after them the last", () => {
    const limits: CalendarLimits = { kept: { first: "2027-07-01", last: "2027-07-20", of: "harvest" } };
    const july = days("2027-07-01", "2027-07-31");
    expect(why("2027-07-05", limits)).toBe("5 July has orders before and after it, so it stays in the harvest.");
    const after = pressDay("2027-08-30", pressDay("2027-06-25", july, limits), limits);
    expect(after).toEqual(days("2027-06-25", "2027-08-30"));
    expect(pressDay("2027-07-20", pressDay("2027-07-01", after, limits), limits)).toEqual(days("2027-07-01", "2027-07-20"));
    // One day with orders is the first day, and pressed again the last day too.
    const one: CalendarLimits = { kept: { first: "2027-07-10", last: "2027-07-10", of: "harvest" } };
    expect(pressDay("2027-07-10", july, one)).toEqual(days("2027-07-10", "2027-07-31"));
    expect(pressDay("2027-07-10", days("2027-07-10", "2027-07-31"), one)).toEqual(days("2027-07-10", "2027-07-10"));
  });

  it("offers the whole season, or its longest free part", () => {
    expect(wholeSeason({ season: summer })).toEqual(days("2027-07-01", "2027-10-16"));
    expect(wholeSeason({ season: summer, taken: [lingonberry] })).toEqual(days("2027-07-01", "2027-08-16"));
    expect(wholeSeason({ season: summer, taken: [{ ...lingonberry, startDate: "2027-06-01", endDate: "2027-07-31" }] })).toEqual(days("2027-08-01", "2027-10-16"));
    expect(wholeSeason({ season: summer, taken: [lingonberry], kept: { first: "2027-10-01", last: "2027-10-02", of: "harvest" } })).toEqual(days("2027-09-11", "2027-10-16"));
    const full = { season: summer, taken: [{ ...lingonberry, startDate: "2027-07-01", endDate: "2027-10-16" }] };
    expect(wholeSeason(full)).toBeNull();
    expect(noFreeDay(full)).toBe("Lingonberry is in Early autumn on 1 Jul – 16 Oct, so no day is free.");
    expect([noFreeDay({}), noFreeDay({ season: summer, taken: [lingonberry] })]).toEqual([null, null]);
  });

  it("cuts days to what is still allowed, and never drops a day with orders", () => {
    const limits: CalendarLimits = { season: summer, taken: [lingonberry] };
    expect(fitDays(days("2027-07-05", "2027-07-20"), limits)).toEqual(days("2027-07-05", "2027-07-20"));
    expect(fitDays(days("2027-06-01", "2027-07-20"), limits)).toEqual(days("2027-07-01", "2027-07-20"));
    expect(fitDays(days("2027-08-10", "2027-10-30"), limits)).toEqual(days("2027-09-11", "2027-10-16"));
    expect(fitDays(days("2026-07-05", "2026-07-20"), limits)).toEqual(days("2027-07-01", "2027-08-16"));
    expect(fitDays(days("2027-07-05", ""), limits)).toEqual(days("2027-07-05", ""));
    expect(fitDays(days("2027-07-10", "2027-07-12"), { ...limits, kept: { first: "2027-07-05", last: "2027-07-20", of: "harvest" } })).toEqual(days("2027-07-05", "2027-07-20"));
    expect(fitDays(days("2027-07-05", "2027-07-20"), { season: summer, taken: [{ ...summer, by: "" }] })).toBeNull();
  });
});

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
const onSeasonDays = vi.fn();
let latest: DateRange;
/** Changes what the form around the calendar allows. */
let allow: (limits: CalendarLimits) => void;

function Form({ start, limits, link, onChange }: { start: DateRange; limits: CalendarLimits; link: boolean; onChange: (value: DateRange) => void }) {
  const [value, setValue] = useState(start);
  return createElement(AdminCalendar, { label: "Days", value, limits, opensOn: limits.season?.startDate ?? "2027-07-01", onChange: (next) => { setValue(next); onChange(next); }, onSeasonDays: link ? onSeasonDays : undefined });
}
function show(limits: CalendarLimits = {}, start = NONE, link = true) {
  latest = start;
  allow = (next) => root.render(createElement(Form, { start, limits: next, link, onChange: (value) => { latest = value; } }));
  return act(async () => allow(limits));
}
const days1 = () => calendar("Days");
const day = (date: string) => dayIn(days1(), date)!;
const months = () => [...days1().querySelectorAll("[role=grid]")].map((grid) => grid.getAttribute("aria-label"));
const button = (name: string) => [...days1().querySelectorAll<HTMLElement>("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent)!.startsWith(name));
const focused = () => (document.activeElement as HTMLElement).dataset.day;
async function key(name: string) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  await act(async () => { document.activeElement!.dispatchEvent(event); });
  return event.defaultPrevented;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone = false;
  onSeasonDays.mockReset();
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe("the calendar (#1246)", () => {
  it("takes the first press as the first day and the second as the last, and starts again for an earlier one", async () => {
    await show();
    expect([chosenIn(days1()), saidIn(days1())]).toEqual(["No days chosen", "Choose the first day, then the last day."]);
    await pressDays("Days", "2027-07-10");
    expect(latest).toEqual(days("2027-07-10", ""));
    expect([chosenIn(days1()), saidIn(days1())]).toEqual(["From 10 Jul 2027", "Now choose the last day. Press the same day again for one day."]);
    await pressDays("Days", "2027-07-05");
    expect(latest).toEqual(days("2027-07-05", ""));
    await pressDays("Days", "2027-08-02");
    expect(latest).toEqual(days("2027-07-05", "2027-08-02"));
    expect(chosenIn(days1())).toBe("5 Jul – 2 Aug 2027");
    expect(["2027-07-04", "2027-07-05", "2027-07-20", "2027-08-02", "2027-08-03"].map((date) => day(date).getAttribute("aria-selected"))).toEqual(["false", "true", "true", "true", "false"]);
    await pressDays("Days", "2027-07-20", "2027-07-20");
    expect(latest).toEqual(days("2027-07-20", "2027-07-20"));
    expect(day("2027-07-20").getAttribute("aria-label")).toBe("Tuesday 20 July 2027, first day, last day");
  });

  it("changes nothing for a refused day, says why below and in the day's name, and leads to the season's days", async () => {
    await show({ season: summer, taken: [lingonberry] }, days("2027-07-01", "2027-08-16"));
    expect(saidIn(days1())).toBe("You can choose days from 1 July to 16 October.");
    await pressDays("Days", "2027-08-20");
    expect(latest).toEqual(days("2027-07-01", "2027-08-16"));
    expect(saidIn(days1())).toBe("20 August is taken. Lingonberry is in Early autumn on 17 Aug – 10 Sept.");
    expect(button("Change the season")).toBeUndefined();
    await pressDays("Days", "2027-10-20");
    const text = "20 October is after the season. Summer 2027 ends on 16 October.";
    expect(latest).toEqual(days("2027-07-01", "2027-08-16"));
    expect(saidIn(days1())).toBe(text);
    // Not `disabled`, so the keyboard and a screen reader reach it.
    expect([day("2027-10-20").getAttribute("aria-disabled"), day("2027-10-20").disabled, day("2027-10-20").getAttribute("aria-label")]).toEqual(["true", false, `Wednesday 20 October 2027. ${text}`]);
    await press(button("Change the season")!);
    expect(onSeasonDays).toHaveBeenCalledTimes(1);
    expect(focused()).toBe("2027-10-20");
    // A longer season takes the reason away by itself.
    await act(async () => allow({ season: { ...summer, endDate: "2027-10-31" } }));
    expect(saidIn(days1())).toBe("You can choose days from 1 July to 31 October.");
    expect(day("2027-10-20").hasAttribute("aria-disabled")).toBe(false);
  });

  it("keeps the day that the season's dialog gives the focus back to, also when its month moves to another place (#1268)", async () => {
    await show({ season: summer }, days("2027-10-01", ""));
    await pressDays("Days", "2027-10-20");
    await press(button("Change the season")!);
    const asked = day("2027-10-20");
    expect([months(), document.activeElement === asked]).toEqual([["September 2027", "October 2027"], true]);
    await act(async () => allow({ season: { ...summer, endDate: "2027-11-30" } }));
    expect(months()).toEqual(["October 2027", "November 2027"]);
    expect([asked.isConnected, document.activeElement === asked]).toEqual([true, true]);
  });

  it("offers no way to the season's days without a place to change them", async () => {
    await show({ season: summer }, NONE, false);
    await pressDays("Days", "2027-10-20");
    expect(button("Change the season")).toBeUndefined();
  });

  it("stops at the months of the season and says why", async () => {
    await show({ season: summer });
    expect(months()).toEqual(["July 2027", "August 2027"]);
    expect(button("Earlier month")!.getAttribute("aria-label")).toBe("Earlier month. The season starts in July.");
    await press(button("Earlier month")!);
    expect([months()[0], saidIn(days1())]).toEqual(["July 2027", "The season starts in July."]);
    await press(button("Later month")!);
    expect([months(), saidIn(days1())]).toEqual([["August 2027", "September 2027"], "You can choose days from 1 July to 16 October."]);
    await press(button("Later month")!);
    await press(button("Later month")!);
    expect([months(), saidIn(days1()), button("Later month")!.getAttribute("aria-disabled")]).toEqual([["September 2027", "October 2027"], "The season ends in October.", "true"]);
  });

  it.each([["two months", false], ["one month on a phone", true]])("keeps the focus on the arrow from the first month to the last and back, with %s (#1268)", async (_shown, onPhone) => {
    phone = onPhone;
    await show({ season: summer });
    for (const [name, last] of [["Later month", "October 2027"], ["Earlier month", "July 2027"]]) {
      button(name)!.focus();
      for (let turns = 0; turns < 4; turns += 1) {
        // Enter goes to what has the focus.
        await press(document.activeElement as HTMLElement);
        expect(document.activeElement === button(name)).toBe(true);
      }
      expect([months().at(name === "Later month" ? -1 : 0), button(name)!.getAttribute("aria-disabled")]).toEqual([last, "true"]);
    }
  });

  it("shows one month on a phone, and one when the season has no more", async () => {
    await show({ season: { ...summer, startDate: "2027-07-05", endDate: "2027-07-25" } });
    expect(months()).toEqual(["July 2027"]);
    phone = true;
    await act(async () => root.unmount());
    root = createRoot(container);
    await show({ season: summer });
    expect(months()).toEqual(["July 2027"]);
    await pressDays("Days", "2027-07-05", "2027-10-16");
    expect([months(), latest]).toEqual([["October 2027"], days("2027-07-05", "2027-10-16")]);
  });

  it("brings the whole season back, or its longest free part", async () => {
    await show({ season: summer, taken: [lingonberry] }, days("2027-07-05", "2027-07-06"));
    await press(button("Use the whole season")!);
    expect(latest).toEqual(days("2027-07-01", "2027-08-16"));
    expect(button("Use the whole season")).toBeUndefined();
  });

  it("marks the days with orders, and moves the days around them", async () => {
    await show({ season: summer, kept: { first: "2027-07-05", last: "2027-07-20", of: "harvest" } }, days("2027-07-05", "2027-07-31"));
    expect(saidIn(days1())).toBe("Days with orders (5 Jul – 20 Jul) always stay. Choose a day before or after them.");
    expect(day("2027-07-20").getAttribute("aria-label")).toBe("Tuesday 20 July 2027, has orders");
    await pressDays("Days", "2027-07-10");
    expect(saidIn(days1())).toBe("10 July has orders before and after it, so it stays in the harvest.");
    await pressDays("Days", "2027-07-01", "2027-07-20");
    expect(latest).toEqual(days("2027-07-01", "2027-07-20"));
  });

  it("is one stop for Tab, and its keys move by day, week and month, also over a refused day", async () => {
    await show({ season: summer }, days("2027-07-29", "2027-07-31"));
    const stops = () => [...days1().querySelectorAll<HTMLElement>('[data-day][tabindex="0"]')].map((item) => item.dataset.day);
    expect(stops()).toEqual(["2027-07-29"]);
    day("2027-07-29").focus();
    const path: Array<string | undefined> = [];
    for (const name of ["ArrowRight", "ArrowDown", "Home", "End", "ArrowLeft", "ArrowUp", "PageDown", "PageDown", "PageUp"]) { expect(await key(name)).toBe(true); path.push(focused()); }
    expect(path).toEqual(["2027-07-30", "2027-08-06", "2027-08-02", "2027-08-08", "2027-08-07", "2027-07-31", "2027-08-31", "2027-09-30", "2027-08-30"]);
    expect(stops()).toEqual(["2027-08-30"]);
    expect(await key("Tab")).toBe(false);
    // The days after the season can be read, but not the months after it.
    await pressDays("Days", "2027-10-20");
    day("2027-10-20").focus();
    await key("ArrowRight");
    expect(focused()).toBe("2027-10-21");
    await key("PageDown");
    expect([focused(), saidIn(days1())]).toEqual(["2027-10-21", "The season ends in October."]);
    expect(latest).toEqual(days("2027-07-29", "2027-07-31"));
  });

  it("goes over New Year, a leap day and the night the clocks change, one day at a time", async () => {
    await show({}, days("2027-12-31", "2028-01-01"));
    day("2027-12-31").focus();
    await key("ArrowRight");
    expect(focused()).toBe("2028-01-01");
    await pressDays("Days", "2028-02-28");
    day("2028-02-28").focus();
    await key("ArrowRight");
    expect(focused()).toBe("2028-02-29");
    await key("ArrowRight");
    expect(focused()).toBe("2028-03-01");
    // 26 March 2028 has 23 hours in Finland, 29 October 25.
    await pressDays("Days", "2028-03-25");
    day("2028-03-25").focus();
    await key("ArrowRight");
    await key("ArrowRight");
    expect(focused()).toBe("2028-03-27");
    await pressDays("Days", "2028-10-29");
    expect(day("2028-10-29").getAttribute("aria-label")).toContain("Sunday 29 October 2028");
  });
});
