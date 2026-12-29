import type { shops } from "@/db/schema";
import { DomainError } from "./errors";
import { FULFILLED_STATUSES } from "./order-transitions";

/** For staff only: a level changes no price and sends no message. */
export type CustomerLevel = "VIP" | "REGULAR";
/** `periodMonths` null is all time. */
export type CustomerLevelRule = { periodMonths: number | null; vipMinOrders: number; vipMinVolumeMl: number; regularMinOrders: number };
export const LEVEL_PERIOD_MONTHS = [12, 24, 36] as const;

type LevelColumns = "customerLevelPeriodMonths" | "vipMinOrders" | "vipMinVolumeMl" | "regularMinOrders";

export function levelRuleOf(shop: Pick<typeof shops.$inferSelect, LevelColumns>): CustomerLevelRule {
  return { periodMonths: shop.customerLevelPeriodMonths, vipMinOrders: shop.vipMinOrders, vipMinVolumeMl: shop.vipMinVolumeMl, regularMinOrders: shop.regularMinOrders };
}

export function levelRuleColumns(rule: CustomerLevelRule): Pick<typeof shops.$inferSelect, LevelColumns> {
  return { customerLevelPeriodMonths: rule.periodMonths, vipMinOrders: rule.vipMinOrders, vipMinVolumeMl: rule.vipMinVolumeMl, regularMinOrders: rule.regularMinOrders };
}

export function assertLevelRule(rule: CustomerLevelRule) {
  const whole = [rule.vipMinOrders, rule.vipMinVolumeMl, rule.regularMinOrders].every((value) => Number.isSafeInteger(value) && value >= 1);
  const period = rule.periodMonths === null || (LEVEL_PERIOD_MONTHS as readonly number[]).includes(rule.periodMonths);
  if (!whole || !period || rule.regularMinOrders >= rule.vipMinOrders) throw new DomainError("VALIDATION_ERROR", "The rule for customer levels is not valid", 422);
}

/** The first fulfilment day that counts: the same day of the month `months` ago, or the last day of a shorter month. Null is all time. */
export function levelPeriodStart(months: number | null, today: string): string | null {
  if (months === null) return null;
  const [year, month, day] = today.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** Worked out when shown and never stored, so a new rule applies at once. Only orders that were handed over count. */
export function customerLevel(orders: Array<{ status: string; fulfillmentDate: string; volumeMl: number }>, rule: CustomerLevelRule, today: string): CustomerLevel | null {
  const start = levelPeriodStart(rule.periodMonths, today);
  const counted = orders.filter((order) => (FULFILLED_STATUSES as readonly string[]).includes(order.status) && (start === null || order.fulfillmentDate >= start));
  if (counted.length >= rule.vipMinOrders || counted.reduce((sum, order) => sum + order.volumeMl, 0) >= rule.vipMinVolumeMl) return "VIP";
  return counted.length >= rule.regularMinOrders ? "REGULAR" : null;
}
