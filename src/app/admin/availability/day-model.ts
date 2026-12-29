import type { AvailabilityWorkspace } from "@/domain/availability";
import { formatStorefrontDate, formatLitres } from "@/lib/format";

export type AvailabilityData = AvailabilityWorkspace;
type Row = AvailabilityData["rows"][number]["availability"];
type Product = AvailabilityData["products"][number];

/** One berry on one day. */
export type BerryDay = {
  date: string;
  past: boolean;
  /** The row a change goes to: the one customers buy from, never another row of the day (#722). */
  row: Row | null;
  /** `unplanned`: no row to buy from yet. */
  state: "open" | "closed" | "unplanned";
  /** Whether customers can buy from `row` at all. An old row without a harvest does not sell once shared seasons are enforced (#854). */
  sells: boolean;
  /** Counted as in the capacity report (#755): a row customers cannot buy from adds only what its orders hold. */
  capacityMl: number;
  reservedMl: number;
  leftMl: number;
  /** Held by orders on the day's other rows, outside the capacity that a change sets. */
  otherReservedMl: number;
  /** Why litres cannot be planned here, or why a change does not affect sales. */
  note: string | null;
  canPlan: boolean;
};

const covers = (date: string) => ({ startDate, endDate }: { startDate: string; endDate: string }) => startDate <= date && date <= endDate;

/** The dates outside which the product takes no plan while shared seasons are not enforced; afterwards its harvests decide. */
export const saleDates = (product: Product, { sharedSeasonsEnforced }: Pick<AvailabilityData, "sharedSeasonsEnforced">) => sharedSeasonsEnforced ? null : { startDate: product.availableFrom, endDate: product.availableThrough };

function dayNote(data: AvailabilityData, product: Product, date: string, row: Row | null, sells: boolean) {
  if (row) return sells ? null : "No harvest covers this day, so customers cannot order from it. A change here does not open or close sales.";
  const harvests = product.seasons.filter(covers(date));
  if (harvests.length > 1) return "More than one harvest covers this day. Correct the harvest dates first.";
  const dates = saleDates(product, data);
  if (dates ? !covers(date)(dates) : !harvests.some((harvest) => !harvest.archivedAt)) return dates ? `This day is outside the sale dates, ${shortRange(dates.startDate, dates.endDate)}.` : "No harvest covers this day.";
  return null;
}

export function berryDay(data: AvailabilityData, product: Product, date: string): BerryDay {
  const rows = data.rows.filter(({ availability }) => availability.productId === product.id && availability.businessDate === date);
  const row = rows.find(({ mask }) => mask === null)?.availability ?? null;
  const past = date < data.today;
  const sells = row !== null && !(data.sharedSeasonsEnforced && row.seasonId === null);
  // A past day keeps what was planned on it.
  const counts = (candidate: Row) => past ? row === null || candidate === row : sells && candidate === row;
  const sum = (litres: (candidate: Row) => number) => rows.reduce((total, { availability }) => total + litres(availability), 0);
  const capacityMl = sum((candidate) => counts(candidate) ? candidate.capacityMl : candidate.reservedMl);
  const reservedMl = sum((candidate) => candidate.reservedMl);
  const state = row === null ? "unplanned" : sells && row.acceptsOrders && !row.manualSoldOut ? "open" : "closed";
  const note = past ? null : dayNote(data, product, date, row, sells);
  return { date, past, row, state, sells, capacityMl, reservedMl, leftMl: !past && state === "open" ? Math.max(0, capacityMl - reservedMl) : 0, otherReservedMl: reservedMl - (row?.reservedMl ?? 0), note, canPlan: !past && row === null && note === null };
}

/* Words */

export const CLOSE_REASONS = ["Unsafe weather", "No pickers", "Sold to wholesale", "Day is full"];
/** Reasons chosen before the redesign were stored in two languages. */
export const reasonText = (reason: string) => reason.replace(/ \/ (Sääeste|Työvoimapula|Tukkumyynti|Kapasiteetti täynnä)$/, "");
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const write = (date: string, options: Intl.DateTimeFormatOptions) => formatStorefrontDate(date, "en", options).replace(",", "");
/** Friday 1 January */
export const longDay = (date: string) => write(date, { weekday: "long", day: "numeric", month: "long" });
/** Fri 1 January */
export const panelDay = (date: string) => write(date, { weekday: "short", day: "numeric", month: "long" });
export const onDay = (date: string, today: string) => date === today ? "today" : `on ${longDay(date)}`;

/** 28 Dec – 3 Jan */
export function shortRange(from: string, to: string) {
  const day = (date: string) => write(date, { day: "numeric", month: "short" });
  return from === to ? day(from) : `${day(from)} – ${day(to)}`;
}
/** The week's days, with the year when it is not this year's. */
export const weekRange = (from: string, to: string, today: string) => `${shortRange(from, to)}${from.slice(0, 4) !== today.slice(0, 4) && to.slice(0, 4) !== today.slice(0, 4) ? ` ${to.slice(0, 4)}` : ""}`;

/** Litres as staff type them, in millilitres; null when it is not an amount. */
export function parseLitres(text: string) {
  const match = /^(\d{1,6})(?:[.,](\d{1,3}))?$/.exec(text.replace(/[\sL]/gi, ""));
  return match && Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"));
}
/** The same without thousands separators, for a field. */
export const litresText = (ml: number) => formatLitres(ml, "en").replaceAll(",", "");
