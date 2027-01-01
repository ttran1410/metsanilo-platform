import { describe, expect, it } from "vitest";
import { answerHoursColumns, answerHoursOf, assertAnswerHours, waitsTooLong, type AnswerHours } from "@/domain/answer-hours";

const everyDay: AnswerHours = { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" };
const weekdays: AnswerHours = { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00" };

const late = (since: string, now: string, hours = everyDay, timezone = "Europe/Helsinki") => waitsTooLong(new Date(since).toISOString(), { timezone, ...answerHoursColumns(hours) }, new Date(now));

describe("waiting too long for an answer (#1438)", () => {
  // Each wait is not late one minute before, and late on the minute.
  it.each([
    ["in the daytime", "2027-07-01T10:00+03:00", "2027-07-01T12:00+03:00", everyDay],
    ["written at night", "2027-07-01T23:00+03:00", "2027-07-02T10:00+03:00", everyDay],
    ["written before the morning", "2027-07-01T05:30+03:00", "2027-07-01T10:00+03:00", everyDay],
    ["one hour before the evening", "2027-07-01T19:00+03:00", "2027-07-02T09:00+03:00", everyDay],
    ["over a weekend when nobody answers", "2027-07-02T16:00+03:00", "2027-07-05T10:00+03:00", weekdays],
    ["over the night when the clocks go forward", "2027-03-27T19:00+02:00", "2027-03-28T09:00+03:00", everyDay],
    ["over the night when the clocks go back", "2027-10-30T19:00+03:00", "2027-10-31T09:00+02:00", everyDay],
    ["when a day is shorter than the limit", "2027-07-01T07:00+03:00", "2027-07-02T09:00+03:00", { ...everyDay, to: "09:00" }],
  ])("counts only the hours when the shop answers: %s", (_, since, from, hours) => {
    const moment = Date.parse(new Date(from).toISOString());
    expect(late(since, new Date(moment - 60_000).toISOString(), hours)).toBe(false);
    expect(late(since, new Date(moment).toISOString(), hours)).toBe(true);
  });

  it("goes by the shop's own clock", () => {
    // 10:00 in Helsinki and 9:00 in Stockholm.
    expect(late("2027-07-01T04:00Z", "2027-07-01T07:00Z")).toBe(true);
    expect(late("2027-07-01T04:00Z", "2027-07-01T07:00Z", everyDay, "Europe/Stockholm")).toBe(false);
  });

  it("is never late before it was written", () => expect(late("2027-07-01T12:00+03:00", "2027-07-01T11:00+03:00")).toBe(false));
});

describe("the hours", () => {
  it("are saved as they were", () => {
    expect(answerHoursColumns({ ...weekdays, days: [5, 1, 3, 3] })).toEqual({ chatAnswerDays: "135", chatAnswerFrom: "09:00", chatAnswerTo: "17:00" });
    expect(answerHoursOf(answerHoursColumns(weekdays))).toEqual(weekdays);
  });

  it.each([{ days: [] }, { days: [0] }, { days: [8] }, { from: "20:00" }, { from: "21:00" }, { to: "24:00" }, { from: "8:00" }])("refuses %o", (wrong) => {
    expect(() => assertAnswerHours({ ...everyDay, ...wrong })).toThrow(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });
});
