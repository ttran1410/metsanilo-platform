import { expect, it } from "vitest";
import { laterChoices } from "@/app/admin/inbox/later-times";

const times = (now: string, timezone = "Europe/Helsinki") => laterChoices(new Date(now), timezone).map(({ id, at }) => [id, at.toISOString()]);

it("counts tomorrow and Monday by the shop's day, not the one in UTC", () => {
  // Thursday 23.30 in UTC is Friday 1.30 in Finland.
  expect(times("2027-01-07T23:30:00.000Z")).toEqual([["hours", "2027-01-08T02:30:00.000Z"], ["tomorrow", "2027-01-09T06:00:00.000Z"], ["monday", "2027-01-11T06:00:00.000Z"]]);
  expect(times("2027-01-07T23:30:00.000Z", "America/New_York")[1]).toEqual(["tomorrow", "2027-01-08T13:00:00.000Z"]);
});

it("leaves Monday out on a Sunday, and means the next one on a Monday", () => {
  expect(times("2027-01-10T10:00:00.000Z")).toEqual([["hours", "2027-01-10T13:00:00.000Z"], ["tomorrow", "2027-01-11T06:00:00.000Z"]]);
  expect(times("2027-01-11T10:00:00.000Z")[2]).toEqual(["monday", "2027-01-18T06:00:00.000Z"]);
});

it("keeps 8.00 on the clock when summer time starts in between", () => {
  // Saturday before the clocks move in Finland on 28 March 2027.
  expect(times("2027-03-27T10:00:00.000Z")).toEqual([["hours", "2027-03-27T13:00:00.000Z"], ["tomorrow", "2027-03-28T05:00:00.000Z"], ["monday", "2027-03-29T05:00:00.000Z"]]);
});
