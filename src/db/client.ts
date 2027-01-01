import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { env } from "@/lib/env";
import { isTestDatabaseUrl, isTestSite, WRONG_TEST_DATABASE } from "@/lib/test-site";
import * as schema from "./schema";

export function createDatabaseConnection(url: string, authToken?: string) {
  // Every connection is made here, so a wrong setting cannot point the test site at customers' data (#1454).
  if (isTestSite() && !url.startsWith("file:") && !isTestDatabaseUrl(url)) throw new Error(WRONG_TEST_DATABASE);
  const client = createClient({ url, authToken });
  return { database: drizzle(client, { schema }), close: () => client.close() };
}

export function createDatabase(url: string, authToken?: string) {
  return createDatabaseConnection(url, authToken).database;
}

export type Database = ReturnType<typeof createDatabase>;

let database: Database | undefined;

export function db() {
  const config = env();
  database ??= createDatabase(config.TURSO_DATABASE_URL, config.TURSO_AUTH_TOKEN);
  return database;
}

export function resetDatabaseForTests() {
  database = undefined;
}
