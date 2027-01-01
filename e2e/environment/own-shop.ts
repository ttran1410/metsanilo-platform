/** A second shop from the same build, for a test that looks at everything of today. In the shared shop, other tests add orders. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { newPassword, runDirectory, shopDirectory, shopEnvironment } from "./settings.ts";
import { nextProgram } from "./shop-commands.ts";

const emptyShop = join(runDirectory, "empty-shop.db");

/** Keeps the shop as it is now: with its people, their sign-ins and its season. */
export async function saveEmptyShop() {
  // Loaded only here: Node still prints a warning about it in every program that loads it.
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(join(runDirectory, "shop.db"));
  try {
    database.exec(`VACUUM INTO '${emptyShop.replaceAll("'", "''")}'`);
  } finally {
    database.close();
  }
}

export async function startOwnShop(name: string) {
  const databaseFile = join(runDirectory, `${name}.db`);
  copyFileSync(emptyShop, databaseFile);
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const shop = spawn(process.execPath, [nextProgram, "start", "-p", String(port)], {
    cwd: shopDirectory,
    // The same secret as the shared shop, so the sign-ins are good here too.
    env: {
      ...shopEnvironment({ admin: newPassword(), auth: process.env.QA_AUTH_SECRET! }),
      TURSO_DATABASE_URL: `file:${databaseFile}`,
      BETTER_AUTH_URL: url,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const stop = async () => {
    if (shop.exitCode === null && shop.kill()) await once(shop, "exit");
    for (const end of ["", "-wal", "-shm"]) rmSync(databaseFile + end, { force: true });
  };
  try {
    await answers(url, () => shop.exitCode === null);
  } catch (error) {
    await stop();
    throw error;
  }
  return { url, stop };
}

async function freePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

async function answers(url: string, isRunning: () => boolean) {
  for (const end = Date.now() + 30_000; Date.now() < end && isRunning();) {
    if (
      await fetch(`${url}/en`).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("The test's own shop did not start.");
}
