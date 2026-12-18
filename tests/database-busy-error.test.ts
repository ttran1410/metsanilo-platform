import { describe, expect, it } from "vitest";
import { isBusyDatabaseError } from "@/db/busy-error";

describe("database contention classification", () => {
  it.each(["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "SQLITE_LOCKED", "SQLITE_LOCKED_SHAREDCACHE"])("recognizes %s", (code) => {
    expect(isBusyDatabaseError(Object.assign(new Error("Database operation failed"), { code }))).toBe(true);
  });
  it.each(["database is locked", "SQLITE_BUSY: database is locked", "database table is locked"])("recognizes %s", (message) => {
    expect(isBusyDatabaseError(new Error(message))).toBe(true);
  });
  it.each(["Customer is busy", "Service busy", "A database is locked by policy", "SQLITE_BUSY unrelated validation"])("preserves unrelated error %s", (message) => {
    expect(isBusyDatabaseError(new Error(message))).toBe(false);
  });
});
