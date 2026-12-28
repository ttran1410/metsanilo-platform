import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection } from "@/db/client";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-product-color-"));
const { database, close } = createDatabaseConnection(`file:${join(directory, "upgrade.db")}`);
afterAll(() => {
  close();
  rmSync(directory, { recursive: true, force: true });
});

function migrationsThrough(lastIdx: number) {
  const folder = join(directory, "drizzle");
  mkdirSync(join(folder, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const entries = journal.entries.filter((entry) => entry.idx <= lastIdx);
  writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const { tag } of entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
  return folder;
}

it("gives every existing product a colour and changes nothing else (#941)", async () => {
  await migrate(database, { migrationsFolder: migrationsThrough(54) });
  for (const shop of ["main", "crowded"]) await database.run(sql`INSERT INTO shops (id, slug, name_fi, name_en, timezone, active, pickup_name_fi, pickup_name_en, pickup_address, pickup_instructions_fi, pickup_instructions_en, pickup_time) VALUES (${shop}, ${shop}, 'Kauppa', 'Shop', 'Europe/Helsinki', 1, '', '', '', '', '', '20:00')`);
  const insert = (id: string, shop: string, nameFi: string, nameEn: string, sortOrder: number, active = 1) => database.run(sql`
    INSERT INTO products (id, shop_id, code, slug, name_fi, name_en, available_from, available_through, active, sort_order)
    VALUES (${id}, ${shop}, ${id}, ${id}, ${nameFi}, ${nameEn}, '2026-06-01', '2026-09-30', ${active}, ${sortOrder})`);
  await insert("old-blue", "main", "Vanha mustikka", "Old blueberry", 0, 0);
  await insert("wild-blue", "main", "METSÄMUSTIKKA", "Wild Bilberry", 5);
  await insert("straw", "main", "Mansikka", "Strawberry", 1);
  await insert("lingon", "main", "Puolukka", "Lingonberry", 2);
  await insert("rasp", "main", "Vadelma", "Raspberry", 3);
  await insert("cloud", "main", "Lakka", "Cloudberry", 4);
  for (let index = 0; index < 10; index += 1) await insert(`apple-${index}`, "crowded", "Omena", "Apple", index);
  const before = await database.all<Record<string, unknown>>(sql`SELECT * FROM products ORDER BY id`);

  await migrate(database, { migrationsFolder: migrationsThrough(56) });

  const after = await database.all<Record<string, unknown> & { id: string; shop_id: string; color: string }>(sql`SELECT * FROM products ORDER BY id`);
  expect(after.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== "color")))).toEqual(before);
  const colors = Object.fromEntries(after.map((row) => [row.id, row.color]));
  expect(colors).toMatchObject({ "wild-blue": "blue", lingon: "red", rasp: "pink", cloud: "amber", straw: "teal", "old-blue": "green" });
  const crowded = Array.from({ length: 10 }, (_, index) => colors[`apple-${index}`]);
  expect(new Set(crowded.slice(0, 8)).size).toBe(8);
  expect(crowded.slice(8)).toEqual(crowded.slice(0, 2));
});
