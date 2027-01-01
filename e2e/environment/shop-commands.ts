import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { shopDirectory } from "./settings.ts";

/** `.env.example` has names only. Every other one can hold real settings. */
export const isEnvFile = (name: string) => name.startsWith(".env") && name !== ".env.example";

/** Starts the built shop: `next start`. */
export const nextProgram = join(shopDirectory, "node_modules", "next", "dist", "bin", "next");

/** Runs one command in the shop's folder and stops when it fails. */
export function runInShop(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const { status, error } = spawnSync(command, args, { cwd: shopDirectory, env, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`"${command} ${args.join(" ")}" failed with exit code ${status}`);
}

/** Next.js reads .env files by itself. One with real settings could connect the tests to a real shop. */
export function refuseEnvFiles() {
  if (!existsSync(shopDirectory)) throw new Error("The shop is not built yet. Run: npm test");
  const found = readdirSync(shopDirectory).filter(isEnvFile);
  if (found.length) throw new Error(`Refusing to use ${shopDirectory}: it contains ${found.join(", ")}.`);
}
