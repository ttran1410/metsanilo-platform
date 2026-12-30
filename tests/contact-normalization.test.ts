import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { formatPhone } from "@/domain/phone-number";

describe("customer contact normalization", () => {
  it.each([
    ["+358504679703", "+358504679703"],
    ["358504679703", "+358504679703"],
    ["+358 50 4679703", "+358504679703"],
    ["0504679703", "+358504679703"],
    ["+358 50 467 9703", "+358504679703"],
    ["050 467 9703", "+358504679703"],
    ["+3585405966994", "+3585405966994"],
    ["3585405966994", "+3585405966994"],
    ["05405966994", "+3585405966994"],
    ["054 059 66994", "+3585405966994"],
    ["+358 540 596 6994", "+3585405966994"],
    ["040\u00a05492720", "+358405492720"],
  ])("normalizes Finnish mobile %s", (input, expected) => {


    expect(normalizeMobile(input)).toBe(expected);
  });

  it("normalizes an international E.164 number", () => {
    expect(normalizeMobile("+46 (70) 123-4567")).toBe("+46701234567");
  });

  it.each([
    ["40 123 4567", "+358401234567"],
    ["44 123 4567", "+358441234567"],
    ["+358 (0)40 123 4567", "+358401234567"],
    ["00358 040 123 4567", "+358401234567"],
    ["(+358) 40 123 4567", "+358401234567"],
    // The shortest mobile number, and landlines in Pori, Vaasa and Oulu.
    ["040 123 456", "+35840123456"],
    ["02 634 123", "+3582634123"],
    ["06 123 4567", "+35861234567"],
    ["08 123 4567", "+35881234567"],
    ["\u202a+358 40\u2011123\u20114567\u202c", "+358401234567"],
    ["0046 70 123 45 67", "+46701234567"],
    ["+46 (0)70 123 45 67", "+46701234567"],
    // Here the zero is a part of the number.
    ["+39 06 1234 5678", "+390612345678"],
    ["+225 01 23 45 67 89", "+2250123456789"],
    ["+383 43 201 234", "+38343201234"],
  ])("reads %s as a person means it (#1157)", (input, expected) => {
    expect(normalizeMobile(input)).toBe(expected);
    expect(normalizeMobile(expected)).toBe(expected);
  });

  it.each([
    ["040 555", "PHONE_TOO_SHORT"],
    ["+358 40 55", "PHONE_TOO_SHORT"],
    // A mobile number has at least 8 digits after its zero, a landline 7.
    ["040 123 45", "PHONE_TOO_SHORT"],
    ["050 123 45", "PHONE_TOO_SHORT"],
    ["+358 (0)40 123 45", "PHONE_TOO_SHORT"],
    // Not a number in Häme (03) that starts with 358.
    ["358 40 123 45", "PHONE_TOO_SHORT"],
    ["358 40 555", "PHONE_TOO_SHORT"],
    ["0600 123 456", "PHONE_SERVICE_NUMBER"],
    ["0700 123 456", "PHONE_SERVICE_NUMBER"],
    ["0800 123 456", "PHONE_SERVICE_NUMBER"],
    ["+358 800 123 456", "PHONE_SERVICE_NUMBER"],
    ["040 123 4567 890", "PHONE_TOO_LONG"],
    // Not a Romanian or a Swedish number without a plus.
    ["40 123 4567 89", "PHONE_TOO_LONG"],
    ["46 70 123 45 67", "PHONE_TOO_LONG"],
    ["+46 70 123 45 67 89", "PHONE_TOO_LONG"],
    ["+999 40 123 4567", "PHONE_UNKNOWN_COUNTRY"],
    ["040 123 456O", "INVALID_PHONE"],
    ["040 1234567 +358", "INVALID_PHONE"],
  ])("refuses %s and says why (#1157)", (input, problem) => {
    expect(() => normalizeMobile(input)).toThrow(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422, fieldErrors: { mobile: problem } }));
  });

  it.each([
    ["+358401234567", "+358 40 123 4567"],
    ["040 9990000", "+358 40 999 0000"],
    ["+46701234567", "+46 70 123 45 67"],
    ["+390612345678", "+39 061 234 567 8"],
    ["ask at the farm", "ask at the farm"],
  ])("shows %s as %s", (saved, shown) => {
    expect(formatPhone(saved)).toBe(shown);
  });

  it("trims and lowercases email without altering provider semantics", () => {
    expect(normalizeEmail("  ISMO.RINNE@EXAMPLE.FI ")).toBe("ismo.rinne@example.fi");
    expect(normalizeEmail(" ")).toBeNull();
  });
});
