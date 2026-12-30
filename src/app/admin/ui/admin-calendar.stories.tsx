import { useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react";
import { AdminCalendar } from "./admin-calendar";
import type { CalendarLimits, DateRange } from "./calendar-limits";
import { adminFont } from "./admin-font";

const NONE: DateRange = { startDate: "", endDate: "" };
const SUMMER = { startDate: "2027-07-01", endDate: "2027-10-16", name: "Summer 2027" };
const LINGONBERRY = { startDate: "2027-08-17", endDate: "2027-09-10", by: "Lingonberry is in Late summer 2027" };

function Try({ start = NONE, limits = {}, wrong }: { start?: DateRange; limits?: CalendarLimits; wrong?: string }) {
  const [value, setValue] = useState(start);
  return <><AdminCalendar label="First and last day" value={value} limits={limits} opensOn={limits.season?.startDate ?? "2027-06-01"} errorId={wrong && "wrong"} onChange={setValue} onSeasonDays={limits.season && (() => {})} />{wrong && <p id="wrong" className="ui-field-error">{wrong}</p>}</>;
}
const frame = (children: ReactNode) => <div className={`admin-app ${adminFont.variable}`} style={{ maxWidth: 560, padding: 16, background: "#fff" }}>{children}</div>;

const meta = { title: "Admin / Calendar" } satisfies Meta;
export default meta;
type Story = StoryObj;

/** A new season has no limits. */
export const NothingChosen: Story = { render: () => frame(<Try />) };
/** The first day is chosen and the last day is not. */
export const FirstDayChosen: Story = { render: () => frame(<Try start={{ startDate: "2027-07-10", endDate: "" }} limits={{ season: SUMMER, taken: [LINGONBERRY] }} />) };
export const OneDay: Story = { render: () => frame(<Try start={{ startDate: "2027-07-10", endDate: "2027-07-10" }} />) };
/** Days before and after the season. Press one to read why. */
export const OutsideTheSeason: Story = { render: () => frame(<Try start={SUMMER} limits={{ season: SUMMER }} />) };
/** Another season has some of the days. */
export const UsedByAnotherSeason: Story = { render: () => frame(<Try start={{ startDate: "2027-07-01", endDate: "2027-08-16" }} limits={{ season: SUMMER, taken: [LINGONBERRY] }} />) };
/** Orders on 5 and 20 July. */
export const WithOrders: Story = { render: () => frame(<Try start={{ startDate: "2027-07-01", endDate: "2027-07-31" }} limits={{ season: SUMMER, kept: { first: "2027-07-05", last: "2027-07-20", of: "harvest" } }} />) };
export const NoFreeDay: Story = { render: () => frame(<Try limits={{ season: SUMMER, taken: [{ ...LINGONBERRY, startDate: "2027-06-01", endDate: "2027-10-31" }] }} />) };
export const OneMonth: Story = { render: () => frame(<Try limits={{ season: { startDate: "2027-07-05", endDate: "2027-07-25", name: "July 2027" } }} />) };
export const Wrong: Story = { render: () => frame(<Try start={{ startDate: "2027-07-10", endDate: "" }} limits={{ season: SUMMER }} wrong="Choose the last day." />) };
