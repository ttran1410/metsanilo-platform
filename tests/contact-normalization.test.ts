import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { formatPhone, isLandline } from "@/domain/phone-number";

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


    expect(normalizeMobile(input, "FI")).toBe(expected);
  });

  it("normalizes an international E.164 number", () => {
    expect(normalizeMobile("+46 (70) 123-4567", "FI")).toBe("+46701234567");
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
    expect(normalizeMobile(input, "FI")).toBe(expected);
    expect(normalizeMobile(expected, "FI")).toBe(expected);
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
    expect(() => normalizeMobile(input, "FI")).toThrow(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422, fieldErrors: { mobile: problem } }));
  });

  it.each([
    // Whole numbers that start with the digits of their own country code, then the same ones with it.
    ["NO", "47 12 34 56", "+4747123456"],
    ["NO", "47 47 12 34 56", "+4747123456"],
    ["DK", "45 12 34 56", "+4545123456"],
    ["KZ", "701 123 4567", "+77011234567"],
    ["KZ", "7 701 123 4567", "+77011234567"],
    ["IT", "393 123 4567", "+393931234567"],
    ["IT", "39 393 123 4567", "+393931234567"],
    ["IN", "91234 56789", "+919123456789"],
    ["IN", "91 91234 56789", "+919123456789"],
    ["BR", "55 99123 4567", "+5555991234567"],
    ["SG", "6512 3456", "+6565123456"],
    ["PL", "48 123 45 67", "+48481234567"],
    ["PA", "507 1234", "+5075071234"],
    ["TN", "21 612 345", "+21621612345"],
    ["KW", "9651 2345", "+96596512345"],
    ["FO", "29 81 23", "+298298123"],
    // Landlines in Italy keep their zero and can be shorter than a mobile number.
    ["FI", "+39 0165 4235", "+3901654235"],
    ["IT", "0165 4235", "+3901654235"],
    ["IT", "39 06 1234 5678", "+390612345678"],
    ["IT", "390 854 1775", "+393908541775"],
    ["HU", "06 36 395 956", "+3636395956"],
    ["HU", "+36 30 123 4567", "+36301234567"],
    ["BF", "04 29 71 99", "+22604297199"],
  ] as const)("reads a number of a shop in %s, %s, as %s (#1172)", (country, input, expected) => {
    expect(normalizeMobile(input, country)).toBe(expected);
    expect(normalizeMobile(expected, country)).toBe(expected);
  });

  it("says what is wrong after the code where a number without it starts with a zero (#1172)", () => {
    for (const [country, input] of [["FI", "358 40 555"], ["SE", "46 70 123"]] as const) expect(() => normalizeMobile(input, country)).toThrow(expect.objectContaining({ fieldErrors: { mobile: "PHONE_TOO_SHORT" } }));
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

  it("calls only Finnish numbers that are no mobile a landline (#1211)", () => {
    for (const landline of ["+35825550170", "02 555 0170", "+35895550170", "+358495550170"]) expect(isLandline(landline), landline).toBe(true);
    // The first and the last mobile codes, a number of another country, and what is no number.
    for (const other of ["+358405550131", "+358485550131", "+358505550131", "040 555 0131", "+4685550170", "ask at the farm", ""]) expect(isLandline(other), other).toBe(false);
  });

  it("trims and lowercases email without altering provider semantics", () => {
    expect(normalizeEmail("  ISMO.RINNE@EXAMPLE.FI ")).toBe("ismo.rinne@example.fi");
    expect(normalizeEmail(" ")).toBeNull();
  });
});
