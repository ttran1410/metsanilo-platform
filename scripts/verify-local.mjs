import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { errorsOnly } from "./errors-only.ts";
import { changesSince } from "./examples.ts";
import { freePort, takeTurn } from "./full-check-turn.ts";
import { migrationChangeSetProblem, migrationHashProblems, readJournalTags, readMigrationFileHashes, readPinnedHashes, readPinnedHashesAt } from "./migration-hashes.ts";

const mode = process.argv[2] ?? "quick";
const baseRef = process.argv[3] ?? "main";
// CI runs `checks`, `build`, the tests and the end-to-end tests as separate jobs; together they are `release`.
const validModes = new Set(["quick", "full", "release", "checks", "build"]);

if (!validModes.has(mode)) {
  console.error("Usage: node scripts/verify-local.mjs <quick|full|release|checks|build> [base-ref]");
  process.exit(2);
}

function run(command, args, options = {}) {
  console.info(`\n> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: options.env ?? process.env,
    encoding: options.capture ? "utf8" : undefined,
    stdio: options.capture ? "pipe" : "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (options.capture) {
      process.stderr.write(result.stderr ?? "");
      process.stderr.write(result.stdout ?? "");
    }
    process.exit(result.status ?? 1);
  }

  return options.capture ? (result.stdout ?? "").trim() : "";
}

/** Removed when this process ends in any way: `run` stops it at the first error. */
function temporaryDirectory(name) {
  const directory = mkdtempSync(join(tmpdir(), name));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function npm(script, options) {
  run("npm", ["run", script], options);
}

const running = new Set();

/** Runs commands at the same time. Prints each one when it ends, so the lines do not mix: all of it, or one line when `short`. */
async function together(steps, { short = false } = {}) {
  const codes = await Promise.all(steps.map(({ name, args, env = process.env }) => new Promise((resolve, reject) => {
    const started = Date.now();
    // Its own group, so that a stopped check also stops the processes that npm started.
    const child = spawn("npm", args, { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    running.add(child);
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      running.delete(child);
      const result = `${name} ${code === 0 ? "passed" : "FAILED"} (${Math.round((Date.now() - started) / 1000)} s)`;
      if (!short) console.info(`\n> npm ${args.join(" ")}\n${output.trim()}\n${result}`);
      else console.info(code === 0 ? result : `\n${result}: npm ${args.join(" ")}\n${errorsOnly(output)}\n`);
      resolve(code);
    });
  })));
  return codes.every((code) => code === 0);
}

function stopRunning(signal) {
  for (const child of running) {
    try { process.kill(-child.pid, signal); } catch { /* It has already ended. */ }
  }
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    // Playwright stops its shop only after SIGINT, and needs a moment for it.
    stopRunning("SIGINT");
    for (let waited = 0; running.size && waited < 10_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
    stopRunning("SIGKILL");
    process.exit(1);
  });
}

const script = (name) => ({ name, args: ["run", name] });
const CHECKS = ["typecheck", "lint", "verify:policy"].map(script);
const E2E = ["--prefix", "e2e"];

/** Everything that can block a merge on GitHub, so without the phones, one after another: the first red step is the one to fix. */
async function localChecks({ endToEnd }) {
  const finish = await takeTurn({ onWait: () => console.info("Two full checks are already running on this computer. This one starts when one of them ends. In a hurry? npm run verify:github") });
  try {
    if (endToEnd && !existsSync("e2e/node_modules") && !await together([{ name: "e2e packages", args: [...E2E, "ci", "--no-audit", "--no-fund"] }], { short: true })) return false;
    const checks = endToEnd ? [...CHECKS, { name: "e2e types, lint and format", args: [...E2E, "run", "check"] }] : CHECKS;
    if (!await together(checks, { short: true })) return false;
    if (!await together([{ name: "tests", args: ["run", "test", "--", "--reporter=agent"] }], { short: true })) return false;
    if (!endToEnd) return true;
    const passed = await together([{ name: "build and end-to-end tests", args: [...E2E, "test", "--", "--project=api", "--project=laptop"], env: { ...process.env, SHOP_PORT: String(await freePort()) } }], { short: true });
    // The report of a failure stays until the next run. `.shop` stays too: it makes the next build faster.
    for (const left of [".run", ...(passed ? ["test-results", "playwright-report"] : [])]) rmSync(join("e2e", left), { recursive: true, force: true });
    if (!passed) console.info("More about the failure: npm --prefix e2e run report");
    return passed;
  } finally {
    finish();
  }
}

function git(args) {
  return run("git", args, { capture: true });
}

function changedEntries(mergeBase) {
  const tracked = git(["diff", "--name-status", mergeBase]).split("\n").filter(Boolean);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "--", "src/db/schema.ts", "drizzle", "scripts/migrate.ts", "scripts/seed.ts", "scripts/release.ts"])
    .split("\n")
    .filter(Boolean)
    .map((path) => `A\t${path}`);
  return [...new Set([...tracked, ...untracked])];
}

function validateDatabaseChangeSet(entries) {
  const relevant = entries.filter((entry) => /(?:^|\t)(?:src\/db\/schema\.ts|drizzle\/|scripts\/(?:migrate|seed|release)\.ts)/.test(entry));
  if (relevant.length === 0) {
    console.info("\nNo database-sensitive changes detected relative to the base ref.");
    return false;
  }

  console.info("\nDatabase-sensitive changes:");
  relevant.forEach((entry) => console.info(`  ${entry}`));

  const migrationEntries = relevant.filter((entry) => entry.split("\t").at(-1)?.startsWith("drizzle/"));
  // A modified .sql passes here; validateMigrationPins allows it only when it matches its pin.
  const changeSetProblem = migrationChangeSetProblem(relevant);
  if (changeSetProblem) {
    console.error(`\n${changeSetProblem}`);
    process.exit(1);
  }

  const schemaChanged = relevant.some((entry) => entry.endsWith("\tsrc/db/schema.ts"));
  const newMigration = migrationEntries.some((entry) => entry.startsWith("A\t") && entry.endsWith(".sql"));
  if (schemaChanged && !newMigration) {
    console.error("\nsrc/db/schema.ts changed without a new drizzle SQL migration.");
    process.exit(1);
  }

  const operatorScriptChanged = relevant.some((entry) => /scripts\/(?:seed|release)\.ts$/.test(entry));
  if (operatorScriptChanged) {
    console.info("\nOperator seed/release scripts changed: require explicit maintainer and security review.");
  }

  return schemaChanged || migrationEntries.length > 0 || relevant.some((entry) => entry.endsWith("scripts/migrate.ts"));
}

function validateMigrationPins(mergeBase) {
  const root = process.cwd();
  const basePins = readPinnedHashesAt(root, mergeBase);
  const problems = migrationHashProblems({ tags: readJournalTags(root), fileHashes: readMigrationFileHashes(root), pins: readPinnedHashes(root), basePins });
  if (problems.length) {
    problems.forEach((problem) => console.error(`\n${problem}`));
    process.exit(1);
  }
  console.info(`\nEvery migration matches its pinned hash${basePins ? "; no existing pin changed" : ""}.`);
}

function validateMigrationChain() {
  const directory = temporaryDirectory("metsanilo-migration-check-");
  const databasePath = join(directory, "migration-test.db");
  const environment = {
    ...process.env,
    NODE_ENV: "test",
    TURSO_DATABASE_URL: `file:${databasePath}`,
  };
  delete environment.TURSO_AUTH_TOKEN;
  delete environment.RELEASE_PREFLIGHT;

  console.info(`\nApplying the full migration chain to disposable database: ${databasePath}`);
  run("npm", ["run", "db:migrate"], { env: environment });
}

function buildWithLocalEnvironment() {
  const directory = temporaryDirectory("metsanilo-build-check-");
  const environment = {
    ...process.env,
    TURSO_DATABASE_URL: `file:${join(directory, "build.db")}`,
    BETTER_AUTH_SECRET: "local-verification-better-auth-secret-0001",
    BETTER_AUTH_URL: "http://localhost:3000",
    MEDIA_STORAGE: "local",
    MEDIA_LOCAL_DIR: join(directory, "uploads"),
  };
  delete environment.TURSO_AUTH_TOKEN;
  delete environment.RELEASE_PREFLIGHT;

  npm("build", { env: environment });
}

if (mode === "build") buildWithLocalEnvironment();
else if (!await (mode === "checks" ? together(CHECKS) : localChecks({ endToEnd: mode !== "quick" }))) process.exit(1);

/** Warns and blocks nothing: an example may change, but only when the owner says so (#1389). */
function showChangedExamples(mergeBase) {
  for (const { file, line, message } of changesSince(process.cwd(), mergeBase)) {
    // GitHub shows this beside the changed lines. It reads a new line only as %0A.
    if (process.env.GITHUB_ACTIONS) console.info(`::warning file=${file},line=${line},title=An approved example changed::${message.replaceAll("%", "%25").replaceAll("\n", "%0A")}`);
    else console.info(`\nAn approved example changed, ${file}:${line}\n${message}`);
  }
}

if (mode === "release" || mode === "checks") {
  const mergeBase = git(["merge-base", baseRef, "HEAD"]);
  showChangedExamples(mergeBase);
  const entries = changedEntries(mergeBase);
  validateMigrationPins(mergeBase);
  if (validateDatabaseChangeSet(entries)) validateMigrationChain();
}

console.info(`\nLocal ${mode} verification passed.`);
