/**
 * Fast checks on what changed: types, lint and the related tests (#1393).
 *
 *   npm run verify:changed                 by hand: everything that differs from main
 *   node scripts/check-changed.ts --hook   from an AI tool, which sends its event as JSON on stdin
 *
 * What "changed" means: a file changed when its difference from main is not the same as when the
 * session started or the checks last passed.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { TestError } from "vitest";
import type { TestModule, TestSpecification } from "vitest/node";

/** How often one answer can be sent back. The last time asks the AI to stop and say what is red. */
const MAX_FAILURES = 3;
/** Tests that have not run by then are left to GitHub. */
const TEST_SECONDS = 45;
/** Types and lint have no partial result. After this they are left to GitHub too. */
const TOOL_SECONDS = 90;
const MAX_LINES = 60;
/** Fewer when other sessions already keep the computer busy. */
const testWorkers = () => loadavg()[0] < availableParallelism() ? 4 : 2;

/** Path to content hash of the files that differ from main. */
export type Snapshot = Record<string, string>;
/** `unfinished`: types or lint ran out of time, so nothing is known about them. */
export type CheckResult = { failures: string[]; notes: string[]; unfinished?: boolean };
export type HookEvent = { hook_event_name?: string; session_id?: string; cwd?: string; stop_hook_active?: boolean };
/** `sendBack` goes to the AI and keeps it working; `tell` goes to the owner. */
export type Answer = { sendBack?: string; tell?: string };
/** `seen`: every file, code or not, at the last run that did not pass. */
type State = { passed: Snapshot; seen?: Snapshot; failures: number };

function git(root: string, args: string[]): string | null {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

function isCode(path: string) {
  // `next dev` rewrites next-env.d.ts.
  if (path === "next-env.d.ts") return false;
  return /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) || path === "package.json" || path === "tsconfig.json";
}

export function takeSnapshot(root: string, include: (path: string) => boolean = isCode): Snapshot {
  const base = (git(root, ["merge-base", "origin/main", "HEAD"]) ?? git(root, ["merge-base", "main", "HEAD"]) ?? "HEAD").trim();
  const listed = [
    git(root, ["diff", "--name-only", "--no-renames", "-z", base]),
    git(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ];
  if (listed.includes(null)) throw new Error("Git could not list the changed files.");
  const snapshot: Snapshot = {};
  for (const path of listed.join("").split("\0").filter((path) => path && !path.endsWith("/") && include(path)).sort()) {
    const file = join(root, path);
    snapshot[path] = existsSync(file) ? createHash("sha1").update(readFileSync(file)).digest("hex") : "deleted";
  }
  return snapshot;
}

export function changedSince(before: Snapshot, now: Snapshot): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((path) => before[path] !== now[path]).sort();
}

function stateFile(root: string, session: string) {
  const key = createHash("sha1").update(`${root}\0${session}`).digest("hex");
  return join(tmpdir(), "metsanilo-check-changed", `${key}.json`);
}

function readState(file: string): State | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as State;
  } catch {
    return null;
  }
}

function writeState(file: string, state: State) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state));
}

export async function answerHook(root: string, event: HookEvent, check: (changed: string[]) => Promise<CheckResult>, home = root): Promise<Answer> {
  const file = stateFile(root, event.session_id ?? "");
  const saved = readState(file);
  if (event.hook_event_name === "SessionStart") {
    // Also sent when a session resumes or is compacted: unchecked work must stay unchecked.
    if (!saved) writeState(file, { passed: takeSnapshot(root), failures: 0 });
    return {};
  }

  if (!saved && root !== home) {
    // The session moved to another worktree. What is there may be someone else's work.
    writeState(file, { passed: takeSnapshot(root), failures: 0 });
    return { tell: "The fast checks start now in this worktree. For earlier changes here, run npm run verify:changed." };
  }

  const state: State = saved ?? { passed: {}, failures: 0 };
  if (!event.stop_hook_active) state.failures = 0;
  else if (state.failures >= MAX_FAILURES) return { tell: "The fast checks are still red. The AI was asked to say what is wrong." };

  const now = takeSnapshot(root);
  const changed = changedSince(state.passed, now);
  if (!changed.length) return {};
  const everything = takeSnapshot(root, () => true);
  if (state.seen && !changedSince(state.seen, everything).length) {
    // Another run of the same files tells nothing new.
    if (!event.stop_hook_active) return {};
    writeState(file, { ...state, failures: MAX_FAILURES });
    return { sendBack: "The fast checks are still red and no file changed since. Do not try again: tell the owner in plain words what is still red and why." };
  }

  const { failures, notes, unfinished } = await check(changed);
  if (!failures.length) {
    writeState(file, unfinished ? { ...state, seen: everything } : { passed: now, failures: 0 });
    return notes.length ? { tell: notes.join(" ") } : {};
  }
  state.failures += 1;
  writeState(file, { ...state, seen: everything });
  const ask = state.failures >= MAX_FAILURES
    ? `The fast checks failed ${MAX_FAILURES} times. Stop fixing: tell the owner in plain words what is still red and why.`
    : "The fast checks failed. Fix the cause, never weaken a test. If it needs the owner's decision, say what is red and ask.";
  return { sendBack: [ask, ...failures, ...notes].join("\n\n") };
}

const running = new Set<ChildProcess>();

function stopProcess(child: ChildProcess) {
  try {
    // The whole group: the test workers too.
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  } catch {
    // It has already ended.
  }
}

/** No production database, token or storage of the shell reaches a check. */
export function safeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:TURSO_|BLOB_|RELEASE_PREFLIGHT$|NODE_ENV$|VITEST)/.test(name))) as NodeJS.ProcessEnv;
}

function run(root: string, args: string[], seconds: number) {
  return new Promise<{ code: number | null; output: string; late: boolean }>((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env: { ...safeEnvironment(process.env), NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    running.add(child);
    let output = "";
    let late = false;
    const timer = setTimeout(() => { late = true; stopProcess(child); }, seconds * 1000);
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      running.delete(child);
      resolve({ code, output: output.trim(), late });
    });
  });
}

function shorten(output: string) {
  const lines = output.split("\n");
  return lines.length <= MAX_LINES ? output : [...lines.slice(0, MAX_LINES), `… ${lines.length - MAX_LINES} more lines`].join("\n");
}

export async function checkChanged(root: string, changed: string[]): Promise<CheckResult> {
  const files = changed.filter((path) => !path.endsWith(".json") && existsSync(join(root, path)));
  const bin = (path: string) => join(root, "node_modules", path);
  const checks = [
    { name: "Types", again: "npm run typecheck", args: [bin("typescript/bin/tsc"), "--noEmit", "--pretty", "false"], seconds: TOOL_SECONDS },
    ...(files.length ? [
      { name: "Lint", again: "npx eslint <file>", args: [bin("eslint/bin/eslint.js"), "--quiet", "--no-warn-ignored", "--", ...files], seconds: TOOL_SECONDS },
      { name: "Tests", again: "npx vitest run <file>", args: [join(root, "scripts/check-changed.ts"), "--tests", ...files], seconds: TOOL_SECONDS },
    ] : []),
  ];
  const result: CheckResult = { failures: [], notes: [] };
  await Promise.all(checks.map(async ({ name, again, args, seconds }) => {
    const { code, output, late } = await run(root, args, seconds);
    if (late && name === "Tests") result.failures.push(`Tests still ran after ${seconds} seconds and were stopped. Look for an endless loop.\n${shorten(output)}`.trim());
    else if (late) {
      result.unfinished = true;
      result.notes.push(`${name} did not finish in ${seconds} seconds; GitHub checks it.`);
    }
    else if (code !== 0) result.failures.push(`${name} failed (${again}):\n${shorten(output)}`);
    else if (name === "Tests" && output) result.notes.push(output);
  }));
  return result;
}

/** Without what the test wrote to the console: only the error, the difference and the place. */
function describeFailure(name: string, error: TestError | undefined) {
  const place = error?.stacks?.[0];
  const difference = error?.diff ? stripVTControlCharacters(error.diff).split("\n").slice(0, 15).join("\n") : "";
  return [`FAIL ${name}`, stripVTControlCharacters(error?.message ?? "No error message").slice(0, 1000), difference, place && `at ${relative(process.cwd(), place.file)}:${place.line}`].filter(Boolean).join("\n");
}

/** At once, so that they are known even if a later test never ends. */
function printFailures(module: TestModule) {
  if (module.state() !== "failed") return;
  const failures = [
    ...module.errors().map((error) => describeFailure(module.relativeModuleId, error)),
    ...[...module.children.allSuites()].flatMap((suite) => suite.errors().map((error) => describeFailure(`${module.relativeModuleId} > ${suite.fullName}`, error))),
    ...[...module.children.allTests("failed")].map((test) => describeFailure(`${module.relativeModuleId} > ${test.fullName}`, test.result().errors?.[0])),
  ];
  console.info(`${failures.join("\n\n")}\n`);
}

/** Runs the tests related to the files: those that failed before and the closest first, for at most TEST_SECONDS. */
async function runRelatedTests(root: string, files: string[]) {
  const { createVitest, BaseSequencer } = await import("vitest/node");
  const names = files.map((file) => file.replace(/(?:\/index)?\.\w+$/, "").split("/").slice(-2).join("/"));
  const isClose = (path: string) => {
    if (files.some((file) => path === join(root, file))) return true;
    const text = readFileSync(path, "utf8");
    return names.some((name) => text.includes(`${name}"`));
  };
  class ClosestFirst extends BaseSequencer {
    async sort(specifications: TestSpecification[]) {
      const order = new Map(specifications.map((specification) => {
        const path = specification.moduleId;
        const failedBefore = this.ctx.cache.getFileTestResults(`${specification.project.name}:${relative(root, path)}`)?.failed;
        return [specification, { group: failedBefore ? 0 : isClose(path) ? 1 : 2, size: statSync(path).size }];
      }));
      // Small files first, so that more of them fit in the time.
      return [...specifications].sort((a, b) => order.get(a)!.group - order.get(b)!.group || order.get(a)!.size - order.get(b)!.size);
    }
  }

  const vitest = await createVitest("test", {
    root, watch: false, related: files.map((file) => join(root, file)), passWithNoTests: true,
    reporters: [{ onTestModuleEnd: printFailures }], silent: true, maxWorkers: testWorkers(), sequence: { sequencer: ClosestFirst },
  }, { envDir: false }); // Vite would read the .env files.
  let late = false;
  const specifications = await vitest.getRelevantTestSpecifications();
  const timer = setTimeout(() => { late = true; void vitest.cancelCurrentRun("keyboard-input"); }, TEST_SECONDS * 1000);
  if (specifications.length) await vitest.start();
  clearTimeout(timer);

  const errors = vitest.state.getUnhandledErrors();
  for (const error of errors) console.info(`${describeFailure("Error outside a test", error as TestError)}\n`);
  const modules = vitest.state.getTestModules();
  const finished = modules.filter((module) => module.state() === "passed" || module.state() === "failed").length;
  if (late) console.info(`Only ${finished} of ${specifications.length} related test files ran in ${TEST_SECONDS} seconds; GitHub runs the rest.`);
  await vitest.close();
  process.exit(errors.length || modules.some((module) => module.state() === "failed") ? 1 : 0);
}

const home = realpathSync(join(dirname(fileURLToPath(import.meta.url)), ".."));

function findRoot(cwd: string) {
    const root = git(cwd, ["rev-parse", "--show-toplevel"])?.trim();
  // The session may stand in another worktree of this repository, or in another repository.
  return root && existsSync(join(root, "scripts/check-changed.ts")) ? root : home;
}

async function main(args: string[]) {
  if (args[0] === "--tests") return runRelatedTests(process.cwd(), args.slice(1));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => { running.forEach(stopProcess); process.exit(1); });
  }

  const hook = args[0] === "--hook";
  const event = hook ? JSON.parse(readFileSync(0, "utf8")) as HookEvent : {};
  const root = findRoot(event.cwd ?? process.cwd());
  if (!existsSync(join(root, "node_modules"))) {
    const text = "The fast checks did not run: node_modules is missing. Run npm ci.";
    console.info(hook ? JSON.stringify({ systemMessage: text }) : text);
    process.exit(hook ? 0 : 1);
  }

  if (!hook) {
    const changed = Object.keys(takeSnapshot(root));
    const { failures, notes, unfinished }: CheckResult = changed.length ? await checkChanged(root, changed) : { failures: [], notes: ["No code changed."] };
    console.info([...failures, ...notes, failures.length ? "Fast checks FAILED." : unfinished ? "Fast checks did not finish." : "Fast checks passed."].join("\n\n"));
    process.exit(failures.length || unfinished ? 1 : 0);
  }
  const { sendBack, tell } = await answerHook(root, event, (changed) => checkChanged(root, changed), home);
  if (sendBack) {
    console.error(sendBack);
    process.exit(2);
  }
  if (tell) console.info(JSON.stringify({ systemMessage: tell }));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
