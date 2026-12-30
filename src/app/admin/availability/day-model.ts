import type { AvailabilityWorkspace } from "@/domain/availability";
import { formatStorefrontDate, formatLitres } from "@/lib/format";

export type AvailabilityData = AvailabilityWorkspace;
type Row = AvailabilityData["rows"][number]["availability"];
type Product = AvailabilityData["products"][number];

/** Why the server refuses every change of a day. */
export type DayBlock = { title: string; text: string; /** The first later day that takes litres. */ opensOn: string | null };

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
  /** Why a change does not affect sales. */
  note: string | null;
  block: DayBlock | null;
  /** Whether the server takes a change of the day: its litres, closing it or its cutoff. */
  canChange: boolean;
};

const covers = (date: string) => ({ startDate, endDate }: { startDate: string; endDate: string }) => startDate <= date && date <= endDate;

/** The harvests whose days can be planned and changed, as `classifyPlanningAssignment` decides it. */
const PLANNABLE: Product["seasons"][number]["effectiveStatus"][] = ["UPCOMING", "ACTIVE", "PAUSED"];

/** The dates outside which the product takes no plan while shared seasons are not enforced; afterwards its harvests decide. */
export const saleDates = (product: Product, { sharedSeasonsEnforced }: Pick<AvailabilityData, "sharedSeasonsEnforced">) => sharedSeasonsEnforced ? null : { startDate: product.availableFrom, endDate: product.availableThrough };

/** Why the days of a harvest outside `PLANNABLE` cannot be changed. The harvest's own state comes before its season's. */
function harvestBlock({ status, archivedAt, effectiveStatus }: Product["seasons"][number]) {
  if (effectiveStatus === "NO_SEASON") return { title: "The harvest of this day is not in a season.", text: "Its days cannot be changed." };
  if (effectiveStatus === "ARCHIVED") return { title: `The ${archivedAt ? "harvest" : "season"} of this day is archived.`, text: "Its days can no longer change." };
  return { title: `The ${status === "COMPLETED" ? "harvest" : "season"} of this day is completed.`, text: "Reopen it in Seasons to change this day." };
}

/** The rules of `assertDayEditable` for a day with a row, and of a plan for a day without one. */
function dayBlock(data: AvailabilityData, product: Product, date: string, row: Row | null): DayBlock | null {
  const harvests = product.seasons.filter(covers(date));
  if (harvests.length > 1) return { title: "More than one harvest covers this day.", text: "Correct the harvest dates first.", opensOn: null };
  const { today } = data;
  const dates = saleDates(product, data);
  if (dates) {
    if (covers(date)(dates)) return null;
    const { startDate, endDate } = dates;
    // A berry added without dates has a passed day stored as its sale dates (`createProduct`), so its sales never ended.
    if (startDate === endDate && endDate < today && product.seasons.length === 0) return { title: "No sale dates cover this day.", text: "Add the berry to a season first.", opensOn: null };
    const range = shortRange(startDate, endDate);
    const only = row ? `This day can be changed only within the sale dates, ${range}` : `Litres can be set only for ${range}`;
    // "Active" is a status that staff set, so a season can have it before its first day.
    if (date < startDate) return { title: `Sales start on ${fullDay(startDate, today)}.`, text: row ? `${only}.` : `${only}, also when the season is already active.`, opensOn: startDate };
    return { title: `Sales ${endDate < today ? "ended" : "end"} on ${fullDay(endDate, today)}.`, text: `${only}.`, opensOn: null };
  }
  const [harvest] = harvests;
  // An old row without a harvest keeps the product's own dates, so staff can still close or trim it.
  if (harvest ? PLANNABLE.includes(harvest.effectiveStatus) : row && covers(date)({ startDate: product.availableFrom, endDate: product.availableThrough })) return null;
  const opensOn = product.seasons.filter(({ startDate, effectiveStatus }) => startDate > date && PLANNABLE.includes(effectiveStatus)).map(({ startDate }) => startDate).sort()[0] ?? null;
  const next = opensOn && `The next one starts on ${fullDay(opensOn, today)}.`;
  if (!harvest) return { title: "No harvest covers this day.", text: next ?? "Litres can be set only for days of a harvest.", opensOn };
  const { title, text } = harvestBlock(harvest);
  return { title, text: next ? `${text} ${next}` : text, opensOn };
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
  const block = past ? null : dayBlock(data, product, date, row);
  const note = past || block || row === null || sells ? null : "No harvest covers this day, so customers cannot order from it. A change here does not open or close sales.";
  return { date, past, row, state, sells, capacityMl, reservedMl, leftMl: !past && state === "open" ? Math.max(0, capacityMl - reservedMl) : 0, otherReservedMl: reservedMl - (row?.reservedMl ?? 0), note, block, canChange: !past && block === null };
}

/* Words */

export const CLOSE_REASONS = ["Unsafe weather", "No pickers", "Sold to wholesale", "Day is full"];
/** Reasons chosen before the redesign were stored in two languages. */
export const reasonText = (reason: string) => reason.replace(/ \/ (Sääeste|Työvoimapula|Tukkumyynti|Kapasiteetti täynnä)$/, "");
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const write = (date: string, options: Intl.DateTimeFormatOptions) => formatStorefrontDate(date, "en", options).replace(",", "");
/** Friday 1 January */
export const longDay = (date: string) => write(date, { weekday: "long", day: "numeric", month: "long" });
/** Friday 1 January, with the year when it is not this year's. */
const fullDay = (date: string, today: string) => `${longDay(date)}${date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`}`;
/** 1 January */
export const dayAndMonth = (date: string) => write(date, { day: "numeric", month: "long" });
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
export const litresText = (ml: number) => formatLitres(ml, "fi").replace(/\s/g, "");
