import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { PrivateLinkError, PrivateLinkToken, privateLinkEnd } from "@/lib/private-link";

// #1217: the part that every kind of private link shares. The pickers' page (#1190) uses it too.
const SECRET = "0123456789abcdef0123456789abcdef";
const token = PrivateLinkToken.read(SECRET)!;

describe("the secret", () => {
  it("is 128 random bits, new each time", () => {
    const secrets = Array.from({ length: 50 }, () => PrivateLinkToken.make().path("/fi/order").split("/").at(-1)!);
    for (const secret of secrets) expect(secret).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(secrets).size).toBe(50);
  });

  it.each([undefined, null, 5, {}, [SECRET], "", SECRET.slice(1), `${SECRET}0`, SECRET.toUpperCase(), `${SECRET}\n`, ` ${SECRET}`, SECRET.replace("0", "g")])("does not read %j", (value) => {
    expect(PrivateLinkToken.read(value)).toBeNull();
  });

  it("never prints", () => {
    const printed = [`${token}`, String(token), JSON.stringify({ token }), inspect({ deep: [token] }), inspect(token, { showHidden: true }), Object.values(token).join()];
    for (const text of printed) expect(text).not.toContain(SECRET);
    expect(printed[0]).toBe("[private link]");
  });

  it("comes out in the address that is given away, and in a query", async () => {
    expect(token.path("/fi/order")).toBe(`/fi/order/${SECRET}`);
    expect(await token.inQuery(async (secret) => secret)).toBe(SECRET);
  });
});

it("keeps nothing of a failed query but its code", async () => {
  const failed = (error: unknown) => token.inQuery(() => Promise.reject(error)).then(() => null, (thrown: unknown) => thrown as Error);
  const driver = Object.assign(new Error(`no such table, params: ${SECRET}`), { code: "SQLITE_BUSY" });
  for (const error of [driver, new Error(`Failed query: select ? params: ${SECRET}`, { cause: driver }), new Error(SECRET), SECRET]) {
    const thrown = await failed(error);
    expect(thrown).toBeInstanceOf(PrivateLinkError);
    expect(inspect(thrown, { depth: null, showHidden: true }) + JSON.stringify(thrown) + String(thrown?.stack)).not.toContain(SECRET);
  }
  expect(await failed(driver)).toMatchObject({ code: "SQLITE_BUSY" });
});

describe("the last day", () => {
  const end = (...days: [string, ...string[]]) => privateLinkEnd(days, 3, "Europe/Helsinki").toISOString();

  it("ends with the day three months later, by the shop's clock", () => {
    // From summer time to winter time, and back.
    expect(end("2026-08-20")).toBe("2026-11-20T22:00:00.000Z");
    expect(end("2026-02-10")).toBe("2026-05-10T21:00:00.000Z");
  });

  it("takes the last day of a shorter month", () => {
    expect(end("2026-11-30")).toBe("2027-02-28T22:00:00.000Z");
    expect(end("2027-11-30")).toBe("2028-02-29T22:00:00.000Z");
  });

  it("is right on the day the clock changes", () => {
    // 25 October 2026 has 25 hours in Helsinki, and 28 March 2027 has 23.
    expect(end("2026-07-25")).toBe("2026-10-25T22:00:00.000Z");
    expect(end("2026-12-28")).toBe("2027-03-28T21:00:00.000Z");
  });

  it("counts from the last of the days", () => {
    expect(end("2026-08-20", "2026-09-02", "2026-06-01")).toBe(end("2026-09-02"));
  });
});
