import { expect, it } from "vitest";
import { withoutRandomDigits } from "./without-random-digits";

it("takes out random IDs and times, and keeps every other number", () => {
  const random = { id: "41002378-2c22-493f-bde1-81e81b3cc802", createdAt: "2027-01-01T17:55:12.555Z" };
  expect(withoutRandomDigits(random)).not.toMatch(/4100|555/);
  expect(withoutRandomDigits({ ...random, totalCents: 4100, mobile: "+358405550132" })).toMatch(/4100.*5550132/);
  expect(withoutRandomDigits(JSON.stringify({ ...random, totalCents: 4100 }))).toContain("4100");
});
