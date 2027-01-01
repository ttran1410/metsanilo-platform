import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { addCalendarDays } from "@/lib/calendar-date";
import { addCalendarMonths, instantInTimezone } from "@/lib/format";

/**
 * A private link: an address with a secret in it, for somebody without an account (ADR-0028). Whoever has the address may
 * open the page, so the secret must never reach a log, an error or the audit log.
 *
 * This file knows nothing about what the link opens. Each kind of link keeps its secret in its own table and decides who
 * may have one: orders in `src/domain/order-links.ts`, pickers in `src/domain/picker-links.ts`. A new kind of link uses this
 * file too: ESLint refuses random secrets made elsewhere, and `tests/private-link.test.ts` checks the page of every link (#1415).
 */

/** The shape of every secret: 128 random bits. */
const SECRET = /^[0-9a-f]{32}$/;
const HIDDEN = "[private link]";

/** A failed query names its values in its message, so nothing of the first error is kept but its code. */
export class PrivateLinkError extends Error {
  readonly name = "PrivateLinkError";
  constructor(readonly code?: string) { super("The query with a private link failed"); }
}

/**
 * The secret of one link. It prints as "[private link]" in a text, in JSON and in the console, and comes out in two places
 * only: into a query (`inQuery`), and into the address that is given to somebody (`path`).
 */
export class PrivateLinkToken {
  readonly #secret: string;
  private constructor(secret: string) { this.#secret = secret; }

  static make() { return new PrivateLinkToken(randomBytes(16).toString("hex")); }

  /** From an address, a request or a saved row. Null when it cannot be a secret, so that nobody asks the database. */
  static read(value: unknown) { return typeof value === "string" && SECRET.test(value) ? new PrivateLinkToken(value) : null; }

  /** The only way to look a secret up or to save it. Pass one query and nothing else: its error is replaced. */
  async inQuery<T>(query: (secret: string) => PromiseLike<T>): Promise<T> {
    try {
      return await query(this.#secret);
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;
      throw new PrivateLinkError(typeof code === "string" ? code : undefined);
    }
  }

  /** The address without the website, such as "/fi/order/…". Only for the person who may give it away or open it. */
  path(page: `/${string}`) { return `${page}/${this.#secret}`; }

  toString() { return HIDDEN; }
  toJSON() { return HIDDEN; }
  [inspect.custom]() { return HIDDEN; }
}

/** The moment a link stops: the end of the day that is `months` after the last of `days`, by the shop's clock. */
export function privateLinkEnd(days: [string, ...string[]], months: number, timezone: string) {
  const lastDay = addCalendarMonths(days.toSorted().at(-1)!, months);
  return instantInTimezone(addCalendarDays(lastDay, 1), "00:00", timezone);
}
