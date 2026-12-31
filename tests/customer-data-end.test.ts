import { describe, expect, it } from "vitest";
import { customerDataEnd } from "@/domain/customer-data-periods";
import { CLOSED_ORDER_STATUSES, ORDER_STATUSES, isClosedOrderStatus } from "@/domain/order-transitions";

type Customer = Parameters<typeof customerDataEnd>[0];
const HELSINKI = "Europe/Helsinki";
const customer = (values: Partial<Customer> = {}): Customer => ({ createdAt: "2026-05-10T09:00:00.000Z", contactConfirmedAt: null, contactConfirmationExpiresAt: null, retentionHoldUntil: null, ...values });
const order = (fulfillmentDate: string, status = "PICKED_UP") => ({ fulfillmentDate, status });
/** Nothing outside orders. */
const QUIET = { lastMessageAt: null, waiting: false };
const confirmed = (day: string, until: string) => ({ contactConfirmedAt: `${day}T09:00:00.000Z`, contactConfirmationExpiresAt: `${until}T09:00:00.000Z` });

describe("until when a customer's personal data is kept (#1224)", () => {
  it.each<[string, Partial<Customer>, ReturnType<typeof order>[], object]>([
    ["the last order, whichever was entered last", {}, [order("2026-08-03"), order("2026-07-01")], { on: "2028-08-03", because: "ORDER", from: "2026-08-03" }],
    ["the day the profile was added, only without an order", {}, [], { on: "2028-05-10", because: "ADDED", from: "2026-05-10" }],
    ["the last order also when the profile was added later", { createdAt: "2027-01-05T09:00:00.000Z" }, [order("2026-08-03")], { on: "2028-08-03", because: "ORDER", from: "2026-08-03" }],
    ["a confirmed contact that lasts longer", confirmed("2028-02-01", "2029-02-01"), [order("2026-08-03")], { on: "2029-02-01", because: "CONTACT", from: "2028-02-01" }],
    ["the last order when the contact was confirmed long ago", confirmed("2026-09-01", "2027-09-01"), [order("2026-08-03")], { on: "2028-08-03", because: "ORDER", from: "2026-08-03" }],
    ["a hold that lasts longest, through its day", { ...confirmed("2028-02-01", "2029-02-01"), retentionHoldUntil: "2029-06-30T23:59:59.000Z" }, [order("2026-08-03")], { on: "2029-06-30", because: "HOLD", from: null }],
    ["the last order when the hold ends before", { retentionHoldUntil: "2027-06-30T23:59:59.000Z" }, [order("2026-08-03")], { on: "2028-08-03", because: "ORDER", from: "2026-08-03" }],
  ])("follows %s", (_reason, values, orders, end) => {
    expect(customerDataEnd(customer(values), orders, HELSINKI, QUIET)).toEqual(end);
  });

  it.each(CLOSED_ORDER_STATUSES)("counts a %s order by its planned day", (status) => {
    expect(customerDataEnd(customer(), [order("2026-08-03", status)], HELSINKI, QUIET)?.on).toBe("2028-08-03");
  });

  it.each(ORDER_STATUSES.filter((status) => !isClosedOrderStatus(status)))("has no end while a %s order is open, also with a hold", (status) => {
    expect(customerDataEnd(customer({ retentionHoldUntil: "2029-06-30T23:59:59.000Z" }), [order("2020-08-03"), order("2020-08-04", status)], HELSINKI, QUIET)).toBeNull();
  });

  it("counts the last message like an order, by the shop's day, and has no end while the customer waits in line (#1201)", () => {
    const message = (lastMessageAt: string | null, waiting = false) => ({ lastMessageAt, waiting });
    expect(customerDataEnd(customer(), [order("2026-08-03")], HELSINKI, message("2026-09-30T22:30:00.000Z"))).toEqual({ on: "2028-10-01", because: "MESSAGE", from: "2026-10-01" });
    expect(customerDataEnd(customer(), [order("2026-08-03")], HELSINKI, message("2026-08-02T09:00:00.000Z"))).toEqual({ on: "2028-08-03", because: "ORDER", from: "2026-08-03" });
    expect(customerDataEnd(customer({ createdAt: "2027-01-05T09:00:00.000Z" }), [], HELSINKI, message("2026-12-01T09:00:00.000Z"))).toEqual({ on: "2028-12-01", because: "MESSAGE", from: "2026-12-01" });
    expect(customerDataEnd(customer(confirmed("2028-02-01", "2029-02-01")), [], HELSINKI, message("2026-12-01T09:00:00.000Z"))?.because).toBe("CONTACT");
    expect(customerDataEnd(customer(), [order("2020-08-03")], HELSINKI, message(null, true))).toBeNull();
  });

  it("ends on the last day of a shorter month", () => {
    expect([order("2024-02-29"), order("2026-02-28"), order("2026-12-31")].map((last) => customerDataEnd(customer(), [last], HELSINKI, QUIET)?.on)).toEqual(["2026-02-28", "2028-02-28", "2028-12-31"]);
  });

  it("reads the day of a time in the shop's zone", () => {
    const night = customer({ createdAt: "2026-05-10T22:30:00.000Z", contactConfirmedAt: "2028-05-10T22:30:00.000Z", contactConfirmationExpiresAt: "2029-05-10T22:30:00.000Z" });
    expect([HELSINKI, "America/Los_Angeles"].map((timezone) => customerDataEnd(night, [], timezone, QUIET))).toEqual([{ on: "2029-05-11", because: "CONTACT", from: "2028-05-11" }, { on: "2029-05-10", because: "CONTACT", from: "2028-05-10" }]);
    expect(customerDataEnd({ ...night, contactConfirmationExpiresAt: null }, [], HELSINKI, QUIET)?.on).toBe("2028-05-11");
  });
});
