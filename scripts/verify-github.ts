/**
 * Brings GitHub's errors back to the one who wrote the change, person or AI tool (#1412).
 *
 *   npm run verify:github   pushes the branch, waits for the workflow Verify, and prints only the errors
 *
 * Exit code 0: everything is green. 1: something must be fixed. 2: GitHub is not ready, run it again.
 */
import { spawnSync } from "node:child_process";
import { realpathSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { endOfLog, errorsOnly } from "./errors-only";

/** AI tools stop a command after about 10 minutes. */
const WAIT_MS = 9 * 60_000;
const PAUSE_MS = 10_000;
/** So many red runs in a row mean that the AI does not understand the problem. */
const MAX_RED_RUNS = 3;
const MAX_ERRORS = 10;

type Run = { databaseId: number; headSha: string; status: string; conclusion: string };
type Job = { id: number; name: string; conclusion: string };
type Annotation = { annotation_level: string; path: string; start_line: number; title: string | null; message: string };
type PullRequest = { number: number; state: string; mergeable: string };
export type Tools = {
  /** Throws with Git's own words when it fails. */
  git: (...args: string[]) => string;
  /** The parsed JSON, the text when it is not JSON, or null when it fails. */
  gh: (...args: string[]) => unknown;
  wait: (ms: number) => Promise<unknown>;
  now: () => number;
  cleanUp: () => void;
};

const REPOSITORY = "repos/{owner}/{repo}";

function describeJob({ gh }: Tools, job: Job) {
  const annotations = (gh("api", `${REPOSITORY}/check-runs/${job.id}/annotations`) ?? []) as Annotation[];
  const errors = annotations.filter((item) => item.annotation_level === "failure" && !item.message.startsWith("Process completed with exit code"));
  const lines = errors.slice(0, MAX_ERRORS).map((error) => `${error.path}:${error.start_line} ${error.title ?? ""}\n${error.message.trim().slice(0, 800)}`);
  if (errors.length > MAX_ERRORS) lines.push(`… and ${errors.length - MAX_ERRORS} more`);
  if (!lines.length) {
    const log = gh("run", "view", "--job", String(job.id), "--log-failed");
    lines.push(log ? endOfLog(String(log)) : `GitHub gave no log. Try: gh run view --job ${job.id} --log-failed`);
  }
  return [`== ${job.name}`, ...lines].join("\n");
}

export async function verifyOnGitHub(tools: Tools): Promise<{ code: 0 | 1 | 2; text: string }> {
  const { git, gh, wait, now, cleanUp } = tools;
  const branch = git("branch", "--show-current");
  if (!branch || branch === "main") return { code: 1, text: "Work on a branch of its own, not on main." };
  if (git("status", "--porcelain")) return { code: 1, text: "Commit your work first: GitHub checks only what is committed." };

  git("push", "--set-upstream", "origin", `HEAD:refs/heads/${branch}`);
  const pullRequest = () => gh("pr", "view", branch, "--json", "number,state,mergeable") as PullRequest | null;
  if (pullRequest()?.state !== "OPEN") return { code: 1, text: "The branch is pushed, but it has no open pull request, so GitHub checks nothing. Open one with gh pr create --draft, then run this again. If there is one, gh may not be signed in: gh auth status." };

  const commit = git("rev-parse", "HEAD");
  const end = now() + WAIT_MS;
  for (; now() < end; await wait(PAUSE_MS)) {
    const runs = (gh("run", "list", "--workflow", "verify.yml", "--branch", branch, "--event", "pull_request", "--limit", "20", "--json", "databaseId,headSha,status,conclusion") ?? []) as Run[];
    const run = runs.find((item) => item.headSha === commit);
    if (!run) {
      // GitHub starts nothing while the branch cannot be merged.
      if (pullRequest()?.mergeable === "CONFLICTING") return { code: 1, text: "The branch has a conflict with main. Merge origin/main into it and solve the conflict." };
      continue;
    }
    if (run.status !== "completed") continue;
    const { jobs } = (gh("api", `${REPOSITORY}/actions/runs/${run.databaseId}/jobs?per_page=100`) ?? { jobs: [] }) as { jobs: Job[] };
    // The job `verify` only repeats that another one is red.
    const failed = jobs.filter((job) => job.name !== "verify" && !["success", "skipped"].includes(job.conclusion));
    if (run.conclusion === "success") {
      cleanUp();
      if (!failed.length) return { code: 0, text: "GitHub is green: every check passed." };
      return { code: 0, text: ["GitHub is green. These do not block, but tell the owner:", ...failed.map((job) => describeJob(tools, job))].join("\n\n") };
    }
    const finished = runs.filter((item) => item.status === "completed" && item.conclusion !== "cancelled");
    const firstGreen = finished.findIndex((item) => item.conclusion === "success");
    const redRuns = firstGreen === -1 ? finished.length : firstGreen;
    const ask = redRuns >= MAX_RED_RUNS
      ? `GitHub was red ${redRuns} times in a row. Stop fixing: tell the owner in plain words what is still red and why.`
      : "GitHub is red. Fix the cause, never weaken a test. Then commit and run this again.";
    return { code: 1, text: [ask, ...failed.map((job) => describeJob(tools, job)), `Everything: gh run view ${run.databaseId}`].join("\n\n") };
  }
  return { code: 2, text: "GitHub is not ready yet. Run this again." };
}

function command(name: string, args: string[]) {
  const { status, stdout, stderr, error } = spawnSync(name, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (error) throw error;
  return { ok: status === 0, stdout: stdout.trim(), stderr: stderr.trim() };
}

async function main() {
  const { code, text } = await verifyOnGitHub({
    git(...args) {
      const { ok, stdout, stderr } = command("git", args);
      // The pre-push check prints its errors on stdout.
      if (!ok) throw new Error(`git ${args[0]} failed:\n${errorsOnly(`${stdout}\n${stderr}`)}`);
      return stdout;
    },
    gh(...args) {
      const { ok, stdout } = command("gh", args);
      if (!ok) return null;
      try { return JSON.parse(stdout); } catch { return stdout; }
    },
    wait: sleep,
    now: Date.now,
    // About 650 MB that only this ticket used.
    cleanUp: () => rmSync("e2e/.shop", { recursive: true, force: true }),
  });
  console.info(text);
  process.exitCode = code;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  await main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
}
