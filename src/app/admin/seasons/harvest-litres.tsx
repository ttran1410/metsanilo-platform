import type { HarvestLitres } from "@/domain/harvest-litres";
import type { listSeasonProductOptions } from "@/domain/shared-seasons";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { subtractCalendarDays } from "@/lib/format";
import { dayAndMonth, parseLitres } from "../availability/day-model";
import { planDays, WEEKDAYS } from "../availability/plan-dates";
import { planLimitError } from "../availability/requests";
import { AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { litres as litresOf, type DateRange } from "./season-model";

/** The litres a new harvest starts with: the same on every chosen weekday (#1247). */

const CHOICES = {
  ALL: { label: "Every day", weekdays: WEEKDAYS }, MON_FRI: { label: "Mon–Fri", weekdays: [1, 2, 3, 4, 5] },
  MON_SAT: { label: "Mon–Sat", weekdays: [1, 2, 3, 4, 5, 6] }, SAT_SUN: { label: "Sat–Sun", weekdays: [6, 0] },
} as const satisfies Record<string, { label: string; weekdays: number[] }>;
export type LitresValues = { litres: string; on: keyof typeof CHOICES };
export const NO_LITRES: LitresValues = { litres: "", on: "ALL" };
/** "every day", or the weekdays such as "Mon–Fri". */
export const weekdaysText = (on: LitresValues["on"]) => on === "ALL" ? "every day" : CHOICES[on].label;

/** Days where orders without a harvest already hold litres. */
export type LegacyReservations = Awaited<ReturnType<typeof listSeasonProductOptions>>[number]["legacyReservations"];

/** Days, as "1 day" or "3 days". */
export const count = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

type LitresPlan = HarvestLitres & { /** Its days that have passed; they get no litres. */ passed: number; /** Why these days cannot get litres. */ problem?: string };

/** What the fields plan from `today` on; null while they are empty or not finished. */
export function litresPlan({ litres, on, startDate, endDate }: LitresValues & DateRange, today: string): LitresPlan | null {
  const capacityMl = parseLitres(litres);
  if (!capacityMl || !startDate || !endDate) return null;
  const weekdays = [...CHOICES[on].weekdays];
  const dates = planDays(startDate < today ? today : startDate, endDate, weekdays);
  const passed = startDate < today ? planDays(startDate, endDate < today ? endDate : subtractCalendarDays(today, 1), weekdays).length : 0;
  const problem = dates.length > 0 ? planLimitError(1, dates.length) ?? undefined
    : passed > 0 ? "These days have passed, so they get no litres. Leave the litres empty." : "None of these days is in the harvest.";
  return { capacityMl, dates, passed, problem };
}

export function wrongLitres(values: LitresValues & DateRange, today: string): { litres?: string } {
  if (values.litres.trim() && !parseLitres(values.litres)) return { litres: "Write the litres, such as 25." };
  const problem = litresPlan(values, today)?.problem;
  return problem ? { litres: problem } : {};
}

/** Litres one save cannot take for all these berries together. */
export function tooManyLitres(plans: (LitresPlan | null)[]) {
  const { maxPlans, maxBatchRows } = AVAILABILITY_PLAN_LIMITS;
  const planned = plans.filter((plan) => plan !== null);
  if (planned.length > maxPlans) return `Only ${maxPlans} berries can get litres at once. Leave the litres of the others empty, and plan them in Availability.`;
  const days = planned.reduce((sum, { dates }) => sum + dates.length, 0);
  return days > maxBatchRows ? `These berries have ${days} days with litres together, and one save takes ${maxBatchRows}. Leave the litres of some empty, and plan them in Availability.` : null;
}

export const litresPayload = (plan: LitresPlan | null) => plan ? { litres: { capacityMl: plan.capacityMl, dates: plan.dates } } : {};

/** "36 days, 900 L in all", or what is missing. */
export function litresSummary(plan: LitresPlan | null) {
  if (!plan) return "You can add litres later. It is not on sale until then.";
  if (plan.problem) return plan.problem;
  return `${count(plan.dates.length)}, ${litresOf(plan.capacityMl * plan.dates.length)} in all${plan.passed > 0 ? `. ${count(plan.passed)} ${plan.passed === 1 ? "has" : "have"} passed and ${plan.passed === 1 ? "gets" : "get"} no litres.` : ""}`;
}

export const LitresDaysOptions = () => Object.entries(CHOICES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>);

/** Litres and weekdays, with what they come to. Selling again needs the litres (#1248), so they are not `optional` there. */
export function LitresFields({ values, plan, error, optional = true, onChange }: { values: LitresValues; plan: LitresPlan | null; error?: string; optional?: boolean; onChange: (change: Partial<LitresValues>) => void }) {
  return <div className="ui-season-litres">
    <div className="ui-season-pair">
      <AdminField label="Litres per day" optional={optional} error={error}>{(control) => <input {...control} name="litres" inputMode="decimal" autoComplete="off" value={values.litres} onChange={(event) => onChange({ litres: event.target.value })} />}</AdminField>
      <AdminField label="On">{(control) => <AdminSelect {...control} name="on" value={values.on} onChange={(event) => onChange({ on: event.target.value as LitresValues["on"] })}><LitresDaysOptions /></AdminSelect>}</AdminField>
    </div>
    <p className="ui-field-hint" role="status">{!error && (plan || optional) && litresSummary(plan)}</p>
  </div>;
}

/** Names the days that would offer litres which orders without a harvest already hold, as Plan capacity does (#703). It stops nothing: there may be more berries. */
export function SoldTwiceNote({ berry, plan, reservations }: { berry: string; plan: LitresPlan | null; reservations: LegacyReservations }) {
  const days = plan ? reservations.filter(({ date, remainingMl }) => plan.capacityMl > remainingMl && plan.dates.includes(date)) : [];
  if (!days.length) return null;
  return <AdminNote kind="blocking-warning" title={`${count(days.length)} of ${berry.toLowerCase()} may sell the same berries twice.`}
    text={`Orders outside the harvest hold litres too. Plan at most ${days.slice(0, 3).map(({ date, remainingMl }) => `${litresOf(remainingMl)} on ${dayAndMonth(date)}`).join(", ")}${days.length > 3 ? `, and less on ${days.length - 3} more` : ""}. You can change single days in Availability.`} />;
}
