/** Starts the built shop on a new, empty database. Playwright runs this before the tests and stops it afterwards. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { port, runDirectory, shopDirectory, shopEnvironment } from "./settings.ts";
import { refuseEnvFiles, runInShop } from "./shop-commands.ts";

const { QA_ADMIN_PASSWORD: admin, QA_AUTH_SECRET: auth } = process.env;
if (!admin || !auth) throw new Error("Start the shop through Playwright: npm test");
refuseEnvFiles();
if (!existsSync(join(shopDirectory, ".next", "BUILD_ID"))) {
  throw new Error("The shop is not built yet. Run: npm test");
}

rmSync(runDirectory, { recursive: true, force: true });
mkdirSync(join(runDirectory, "sessions"), { recursive: true });

const environment = shopEnvironment({ admin, auth });
for (const script of ["db:migrate", "db:seed"])
  runInShop("npm", ["run", "--silent", script], { ...environment, NODE_ENV: "test" });

const next = join(shopDirectory, "node_modules", "next", "dist", "bin", "next");
const shop = spawn(process.execPath, ["--import", join(import.meta.dirname, "..", "diagnose", "server.mjs"), next, "start", "-p", String(port)], {
  cwd: shopDirectory,
  env: environment,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => shop.kill(signal));
shop.on("exit", (code) => process.exit(code ?? 0));
