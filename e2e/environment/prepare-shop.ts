/**
 * Copies the checkout as it is now, also the changes that are not committed, and builds the copy the way production does.
 * The copy never gets an `.env` file, so a developer's own settings cannot reach the tests. The files are only skipped
 * by name: never opened, moved or changed. `npm test` runs this first.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import {
  builtCheckout,
  checkout,
  newPassword,
  newSecret,
  shopDirectory,
  shopEnvironment,
} from "./settings.ts";
import { isEnvFile, refuseEnvFiles, runInShop } from "./shop-commands.ts";

if (builtCheckout) {
  console.log("Using the build that is already in the checkout.");
} else {
  copyCheckout();
  refuseEnvFiles();
  runInShop("npm", ["run", "build"], shopEnvironment({ admin: newPassword(), auth: newSecret() }));
}

function copyCheckout() {
  const packages = join(checkout, "node_modules");
  if (!existsSync(packages)) throw new Error("Install the shop's packages first: npm ci, in the main folder");

  // The last build stays: its cache makes the next one faster.
  mkdirSync(shopDirectory, { recursive: true });
  for (const name of readdirSync(shopDirectory))
    if (name !== ".next") rmSync(join(shopDirectory, name), { recursive: true });

  for (const file of shopFiles()) cpSync(join(checkout, file), join(shopDirectory, file));
  symlinkSync(packages, join(shopDirectory, "node_modules"));
  // Tailwind follows .gitignore only in a Git repository. Without one, it looks for class names in all packages too.
  spawnSync("git", ["init", "--quiet"], { cwd: shopDirectory, stdio: "inherit" });
}

/** Git's list: what is committed and what is new, without ignored files such as databases and uploads. */
function shopFiles() {
  const list = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."];
  const notTheShop = ["e2e", ".agents", ".claude"].map((folder) => `:!${folder}`);
  const { status, stdout, stderr } = spawnSync("git", [...list, ...notTheShop], {
    cwd: checkout,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (status !== 0) throw new Error(`Git could not list the shop's files: ${stderr}`);
  return stdout
    .split("\0")
    .filter((file) => file && !file.endsWith("/")) // A folder is another repository, such as a worktree.
    .filter((file) => !isEnvFile(basename(file)) && existsSync(join(checkout, file)));
}
