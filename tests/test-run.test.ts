import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { migrate as migrateForReal } from "../node_modules/drizzle-orm/libsql/migrator.js";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { removeStoppedRuns, startRun } from "./run/global-setup";

let directory: string;
const open: Array<() => void> = [];
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "metsanilo-test-run-")); });
afterEach(() => {
  open.splice(0).forEach((close) => close());
  rmSync(directory, { recursive: true, force: true });
});

function connect(name: string) {
  const connection = createDatabaseConnection(`file:${join(directory, name)}`);
  open.push(connection.close);
  return connection.database;
}
const contents = async (database: Database) => ({
  tables: await database.all(sql`select type, name, tbl_name, sql from sqlite_master order by type, name`),
  migrations: await database.all(sql`select hash, created_at from __drizzle_migrations order by id`),
});

describe("a database made from the copy", () => {
  it("is the same as one that ran every migration, and can be used at once", async () => {
    const copied = connect("copied.db");
    const real = connect("real.db");
    await migrate(copied, { migrationsFolder: "drizzle" });
    await migrateForReal(real, { migrationsFolder: "drizzle" });
    expect(await contents(copied)).toEqual(await contents(real));
    await copied.run(sql`create table written (id integer)`);
    expect(await copied.all(sql`pragma integrity_check`)).toEqual([{ integrity_check: "ok" }]);
  });

  it("is never used over existing data or for another folder", async () => {
    const database = connect("used.db");
    await database.run(sql`create table mine (id integer)`);
    await migrate(database, { migrationsFolder: "drizzle" });
    expect(await database.all(sql`select name from sqlite_master where name = 'mine'`)).toHaveLength(1);

    const folder = join(directory, "one-migration");
    mkdirSync(join(folder, "meta"), { recursive: true });
    writeFileSync(join(folder, "0000_one.sql"), "CREATE TABLE `only` (`id` integer);");
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ version: "7", dialect: "sqlite", entries: [{ idx: 0, version: "6", when: 1, tag: "0000_one", breakpoints: true }] }));
    const other = connect("other.db");
    await migrate(other, { migrationsFolder: folder });
    expect((await contents(other)).migrations).toHaveLength(1);
  });
});

describe("the data of a test run", () => {
  it("is kept in the run's own folder, which the run removes", async () => {
    expect(basename(tmpdir())).toMatch(/^metsanilo-tests-\d+-/);
    const before = process.env.TMPDIR;
    const run = await startRun(directory);
    try {
      expect(dirname(run.directory)).toBe(directory);
      writeFileSync(join(run.directory, "left-behind.db"), "data");
    } finally {
      run.remove();
    }
    expect(existsSync(run.directory)).toBe(false);
    expect(process.env.TMPDIR).toBe(before);
  });

  it("is removed by the next run when a run was stopped, and a run that still works is left alone", () => {
    const ended = spawnSync(process.execPath, ["-e", ""]).pid;
    const stopped = join(directory, `metsanilo-tests-${ended}-abcdef`);
    const working = join(directory, `metsanilo-tests-${process.pid}-abcdef`);
    const other = join(directory, "metsanilo-photos");
    for (const path of [stopped, working, other]) mkdirSync(path);
    removeStoppedRuns(directory);
    expect([stopped, working, other].map((path) => existsSync(path))).toEqual([false, true, true]);
  });
});

