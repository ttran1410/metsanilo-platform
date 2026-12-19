import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareMigrations } from "../scripts/migration-status";

const local = [
  { tag: "0000_a", when: 100, hash: "h0" },
  { tag: "0001_b", when: 200, hash: "h1" },
  { tag: "0002_c", when: 300, hash: "h2" },
];

describe("migration status", () => {
  it("reports applied and pending migrations", () => {
    const report = compareMigrations(local, [{ hash: "h0", createdAt: 100 }]);
    expect(report.rows.map((row) => row.state)).toEqual(["applied", "pending", "pending"]);
    expect(report.problems).toEqual([]);
  });

  it("flags a migration drizzle will skip because it is older than the newest applied one", () => {
    const report = compareMigrations(local, [{ hash: "h0", createdAt: 100 }, { hash: "h2", createdAt: 300 }]);
    expect(report.rows.map((row) => row.state)).toEqual(["applied", "skipped", "applied"]);
    expect(report.problems[0]).toContain("0001_b");
  });

  it("flags an applied migration whose file was edited", () => {
    const report = compareMigrations(local, [{ hash: "h0", createdAt: 100 }, { hash: "other", createdAt: 200 }]);
    expect(report.rows[1].state).toBe("changed");
    expect(report.problems[0]).toContain("edited");
  });

  it("flags applied migrations that this checkout does not have", () => {
    const report = compareMigrations(local, [{ hash: "h0", createdAt: 100 }, { hash: "x", createdAt: 999 }]);
    expect(report.unknownApplied).toHaveLength(1);
    // A newer unknown row also means drizzle will skip this checkout's unapplied migrations.
    expect(report.rows.map((row) => row.state)).toEqual(["applied", "skipped", "skipped"]);
    expect(report.problems.at(-1)).toContain("ahead of this code");
  });

  it("keeps the committed journal strictly ordered so drizzle applies every migration", () => {
    const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; when: number; tag: string }> };
    journal.entries.forEach((entry, index) => {
      expect(entry.idx).toBe(index);
      if (index > 0) expect(entry.when, `${entry.tag} must be newer than the previous migration`).toBeGreaterThan(journal.entries[index - 1].when);
    });
  });
});
