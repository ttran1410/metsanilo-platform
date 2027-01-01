import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PASSWORD_RULE } from "@/domain/passwords";
import { TEST_SITE_ORIGIN } from "@/lib/test-site";

/**
 * `scripts/test-site.sh` (#1454) against stand-ins for git, npm, vercel, turso and curl, so that nothing real is touched.
 * Each stand-in writes what it was asked to do, and where it matters with which settings.
 */
const SHA = "a".repeat(40);
const PASSWORD = "Synthetic-pass1!";
const TOKEN = "synthetic-database-token";

let directory: string;
let log: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "metsanilo-test-site-"));
  log = join(directory, "calls.log");
  mkdirSync(join(directory, "bin"));
  writeFileSync(log, "");
  fake("git", `case "$*" in
  *"rev-parse --show-toplevel"*) echo /nowhere ;;
  *"rev-parse origin/main"*) echo ${SHA} ;;
  *" archive "*) tar -c -f - -C "${directory}/bin" git ;;
esac`);
  fake("npm", `echo "npm $* url=$TURSO_DATABASE_URL site=$BETTER_AUTH_URL seed-password=\${BOOTSTRAP_ADMIN_PASSWORD:+given} phone=$CONTACT_PHONE" >> "${log}"
if [[ "$*" == *db:seed* && "$SEED_DRY_RUN" == "true" && -n "$FAKE_FILLED" ]]; then echo "Seed refused: existing shop detected." >&2; exit 1; fi`);
  fake("vercel", `echo "vercel $*" >> "${log}"
case "$1" in
  link) mkdir -p .vercel; printf '{"projectName":"%s"}' "\${FAKE_PROJECT:-metsanilo-test}" > .vercel/project.json ;;
  env) printf 'setting %s=%s\\n' "$3" "$(cat)" >> "${log}" ;;
  project) [[ "$2" != inspect || -z "$FAKE_NO_PROJECT" ]] || exit 1 ;;
esac`);
  fake("turso", `echo "turso $*" >> "${log}"
case "$*" in
  "db show metsanilo-test --url") echo "\${FAKE_URL:-libsql://metsanilo-test-someone.turso.io}" ;;
  "db tokens create"*) echo ${TOKEN} ;;
esac`);
  fake("curl", `case "$*" in
  *api/health*) echo '{"status":"ok","release":{"commit":"${SHA}"}}' ;;
  *-sSI*) printf 'HTTP/2 200\\r\\nx-robots-tag: noindex, nofollow\\r\\n' ;;
esac`);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function fake(name: string, body: string) {
  const path = join(directory, "bin", name);
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
}

function run(mode: string, answers: string[], environment: Record<string, string> = {}) {
  const result = spawnSync("bash", ["scripts/test-site.sh", mode], {
    encoding: "utf8",
    input: answers.map((answer) => `${answer}\n`).join(""),
    env: { ...process.env, PATH: `${join(directory, "bin")}:${process.env.PATH}`, ...environment },
  });
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { status: result.status, output: result.stdout + result.stderr, calls };
}
const setUp = (environment?: Record<string, string>) => run("setup", ["y", PASSWORD, PASSWORD, "+358 40 123 4567"], environment);
const changed = (calls: string[]) => calls.filter((call) => /^(setting|vercel (env|deploy)|npm run .*db:|turso db create)/.test(call));

describe("scripts/test-site.sh setup", () => {
  it("fills the test database and publishes the test site, and prints no secret", { timeout: 30_000 }, () => {
    const { status, output, calls } = setUp();
    expect(output).toContain(`Done. Shop: ${TEST_SITE_ORIGIN}/fi`);
    expect(status).toBe(0);
    expect(calls).toContain("vercel link --yes --project metsanilo-test");
    expect(calls).toContain(`vercel deploy --prod --yes --build-env RELEASE_COMMIT_SHA=${SHA} --env RELEASE_COMMIT_SHA=${SHA}`);
    expect(calls).toContain(`setting BETTER_AUTH_URL=${TEST_SITE_ORIGIN}`);
    expect(calls).toContain("setting TURSO_DATABASE_URL=libsql://metsanilo-test-someone.turso.io");
    // Every database command is for the test database, and every seeding and migration runs against it.
    for (const call of calls.filter((call) => call.startsWith("turso db"))) expect(call).toMatch(/^turso db (show|create|tokens create) metsanilo-test\b/);
    for (const call of calls.filter((call) => call.includes(" db:"))) expect(call).toContain("url=libsql://metsanilo-test-someone.turso.io");
    expect(calls.filter((call) => call.includes("db:seed") && call.includes("seed-password=given"))).toEqual([expect.stringContaining("phone=+358401234567")]);
    const secret = calls.find((call) => call.startsWith("setting BETTER_AUTH_SECRET="))!.split("=")[1];
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    for (const hidden of [PASSWORD, TOKEN, secret]) expect(output).not.toContain(hidden);
  });

  it("takes nothing from the terminal it was started in", { timeout: 30_000 }, () => {
    const { calls } = setUp({ TURSO_DATABASE_URL: "libsql://metsanilo-production-someone.turso.io", BETTER_AUTH_URL: "https://metsanilo.vercel.app", SEED_ALLOW_EXISTING: "true" });
    expect(calls.join("\n")).not.toContain("metsanilo-production");
    expect(calls.join("\n")).not.toContain("https://metsanilo.vercel.app");
  });

  it("leaves a filled test shop and its password alone", { timeout: 30_000 }, () => {
    const { status, output, calls } = run("setup", ["y"], { FAKE_FILLED: "1" });
    expect(status).toBe(0);
    expect(output).toContain("already filled");
    expect(calls.filter((call) => call.includes("seed-password=given"))).toEqual([]);
  });

  it("asks again for a password the shop would refuse", { timeout: 30_000 }, () => {
    const simple = "onlysmallletters";
    expect(PASSWORD_RULE.test(simple)).toBe(false);
    const { status, output } = run("setup", ["y", simple, simple, PASSWORD, PASSWORD, ""]);
    expect(output).toContain("too simple");
    expect(status).toBe(0);
  });

  it.each([
    ["the answer is not yes", "setup", ["n"], {}],
    ["Vercel links another project", "setup", ["y"], { FAKE_PROJECT: "metsanilo" }],
    ["the database is not the test database", "setup", ["y"], { FAKE_URL: "libsql://metsanilo-production-someone.turso.io" }],
    ["no password is given", "setup", ["y"], {}],
  ])("saves no setting, publishes nothing and fills no shop when %s", { timeout: 30_000 }, (_, mode, answers, environment) => {
    const { status, calls } = run(mode, answers as string[], environment as Record<string, string>);
    expect(status).not.toBe(0);
    expect(calls.filter((call) => /^(setting|vercel (env|deploy))/.test(call))).toEqual([]);
    expect(calls.filter((call) => call.includes("seed-password=given"))).toEqual([]);
  });
});

describe("scripts/test-site.sh update", () => {
  it("migrates the test database and publishes, and touches no setting and no data", { timeout: 30_000 }, () => {
    const { status, calls } = run("update", ["y"]);
    expect(status).toBe(0);
    expect(changed(calls).map((call) => call.replace(/ url=.*/, ""))).toEqual([
      "npm run --silent db:migrate",
      `vercel deploy --prod --yes --build-env RELEASE_COMMIT_SHA=${SHA} --env RELEASE_COMMIT_SHA=${SHA}`,
    ]);
  });

  it("creates nothing when there is no test project yet", { timeout: 30_000 }, () => {
    const { status, output, calls } = run("update", ["y"], { FAKE_NO_PROJECT: "1" });
    expect(status).not.toBe(0);
    expect(output).toContain("Run: bash scripts/test-site.sh setup");
    expect(changed(calls)).toEqual([]);
    expect(calls.filter((call) => call.startsWith("vercel link"))).toEqual([]);
  });

  it("refuses an unknown command", () => {
    const { status, calls } = run("remove", []);
    expect(status).not.toBe(0);
    expect(calls).toEqual([]);
  });
});
