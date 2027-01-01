import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerHook, safeEnvironment, takeSnapshot, type CheckResult } from "../scripts/check-changed";

let root: string;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "metsanilo-check-changed-test-")));
  git("init", "-q", "-b", "main");
  write("src/price.ts", "export const price = (litres: number): number => litres * 2;\n");
  write("next-env.d.ts", "// one\n");
  git("add", ".");
  git("commit", "-qm", "start");
  git("switch", "-qc", "chore/work");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("what counts as changed", () => {
  const green: CheckResult = { failures: [], notes: [] };
  const red: CheckResult = { failures: ["Types failed: src/price.ts"], notes: [] };
  const start = () => answerHook(root, { hook_event_name: "SessionStart", session_id: root }, async () => green);
  const stop = (check: (changed: string[]) => Promise<CheckResult>, active = false) =>
    answerHook(root, { hook_event_name: "Stop", session_id: root, stop_hook_active: active }, check);

  it("runs nothing when only other files changed or the work was there before the session", async () => {
    write("src/old.ts", "export const old = 1;\n");
    await start();
    write("next-env.d.ts", "// two\n");
    write("docs/note.md", "text\n");
    write(".env.local", "SECRET=1\n");
    const check = vi.fn(async () => green);
    expect(await stop(check)).toEqual({});
    expect(check).not.toHaveBeenCalled();
  });

  it("checks committed, uncommitted, new and deleted files once", async () => {
    write("src/gone.ts", "export const gone = 1;\n");
    git("add", ".");
    git("commit", "-qm", "before the session");
    await start();
    write("src/committed.ts", "export const a = 1;\n");
    git("add", ".");
    git("commit", "-qm", "in the session");
    write("src/new.ts", "export const b = 1;\n");
    write("src/price.ts", "export const price = 3;\n");
    rmSync(join(root, "src/gone.ts"));
    const check = vi.fn(async () => green);
    await stop(check);
    expect(check).toHaveBeenCalledExactlyOnceWith(["src/committed.ts", "src/gone.ts", "src/new.ts", "src/price.ts"]);
    git("add", ".");
    git("commit", "-qm", "the same content");
    expect(await stop(check)).toEqual({});
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("does not count what a merge of main brings in", async () => {
    await start();
    git("switch", "-q", "main");
    write("src/other.ts", "export const other = 1;\n");
    git("add", ".");
    git("commit", "-qm", "someone else");
    git("switch", "-q", "chore/work");
    git("merge", "-q", "main");
    expect(takeSnapshot(root)).toEqual({});
  });

  it("keeps unchecked work when the session resumes", async () => {
    await start();
    write("src/new.ts", "export const b = 1;\n");
    await start();
    const check = vi.fn(async () => green);
    await stop(check);
    expect(check).toHaveBeenCalledExactlyOnceWith(["src/new.ts"]);
  });

  it("gives up after three failures, then lets the AI stop", async () => {
    await start();
    const check = vi.fn(async () => red);
    for (const [index, words] of ["Fix the cause", "Fix the cause", "Stop fixing"].entries()) {
      write("src/price.ts", `export const price = ${index};\n`);
      const { sendBack } = await stop(check, index > 0);
      expect(sendBack).toContain(words);
      expect(sendBack).toContain("src/price.ts");
    }
    write("src/price.ts", "export const price = 9;\n");
    const last = await stop(check, true);
    expect(last.sendBack).toBeUndefined();
    expect(last.tell).toContain("still red");
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("does not run again when the AI stops without changing code", async () => {
    await start();
    write("src/price.ts", "export const price = 1;\n");
    const check = vi.fn(async () => red);
    await stop(check);
    expect((await stop(check, true)).sendBack).toContain("tell the owner");
    expect((await stop(check, true)).sendBack).toBeUndefined();
    expect(await stop(check)).toEqual({}); // a question later
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("checks again when the fix is not in code, such as a new migration", async () => {
    await start();
    write("src/price.ts", "export const price = 1;\n");
    await stop(async () => red);
    write("drizzle/0001.sql", "SELECT 1;\n");
    const check = vi.fn(async () => green);
    expect(await stop(check, true)).toEqual({});
    expect(check).toHaveBeenCalledExactlyOnceWith(["src/price.ts"]);
  });

  it("does not count a check that ran out of time as passed", async () => {
    await start();
    write("src/price.ts", "export const price = 1;\n");
    const late = vi.fn(async () => ({ failures: [], notes: ["Types did not finish."], unfinished: true }));
    expect(await stop(late)).toEqual({ tell: "Types did not finish." });
    expect(await stop(late)).toEqual({}); // a question later
    write("src/new.ts", "export const b = 1;\n");
    const check = vi.fn(async () => green);
    await stop(check);
    expect(check).toHaveBeenCalledExactlyOnceWith(["src/new.ts", "src/price.ts"]);
  });

  it("leaves the work of another worktree alone when the session moves there", async () => {
    write("src/theirs.ts", "export const theirs = 1;\n");
    const check = vi.fn(async () => green);
    const move = () => answerHook(root, { hook_event_name: "Stop", session_id: root }, check, "/where/the/session/started");
    expect((await move()).tell).toContain("verify:changed");
    expect(check).not.toHaveBeenCalled();
    write("src/mine.ts", "export const mine = 1;\n");
    await move();
    expect(check).toHaveBeenCalledExactlyOnceWith(["src/mine.ts"]);
  });
});

it("gives no database or storage of the shell to the checks", () => {
  const env = { PATH: "/bin", TURSO_DATABASE_URL: "libsql://shared", TURSO_AUTH_TOKEN: "x", BLOB_READ_WRITE_TOKEN: "x", RELEASE_PREFLIGHT: "true" } as unknown as NodeJS.ProcessEnv;
  expect(safeEnvironment(env)).toEqual({ PATH: "/bin" });
});

it("sends a type error, a lint error and a broken test back with exit code 2, and only those", () => {
  cpSync("scripts/check-changed.ts", join(root, "scripts/check-changed.ts"));
  symlinkSync(resolve("node_modules"), join(root, "node_modules"));
  write(".gitignore", "node_modules\n");
  write("package.json", '{"type":"module"}');
  write("tsconfig.json", '{"compilerOptions":{"strict":true,"noEmit":true,"module":"esnext","moduleResolution":"bundler","target":"es2022","skipLibCheck":true,"types":[]},"include":["src","tests"]}');
  write("eslint.config.mjs", 'import ts from "typescript-eslint";\nexport default [{ files: ["**/*.ts"], languageOptions: { parser: ts.parser }, rules: { "no-debugger": "error" } }];\n');
  const test = (name: string, body: string) => `import { expect, it } from "vitest";\nimport { price } from "../src/price";\nit("${name}", () => { ${body} });\n`;
  write("tests/price.test.ts", test("doubles", "expect(price(2)).toBe(4);"));
  write("tests/env.test.ts", test("reads no env file", "price(1); expect((import.meta as unknown as { env: Record<string, string> }).env.VITE_LEAK).toBeUndefined();"));
  write("tests/unrelated.test.ts", 'import { it } from "vitest";\nit("is red but unrelated", () => { throw new Error("unrelated"); });\n');
  write(".env", "VITE_LEAK=leaked\n");
  git("add", ".");
  git("commit", "-qm", "project");
  const hook = (event: string) => spawnSync(process.execPath, ["scripts/check-changed.ts", "--hook"], {
    cwd: root, encoding: "utf8", input: JSON.stringify({ hook_event_name: event, session_id: "end-to-end", cwd: root }),
  });
  expect(hook("SessionStart").status).toBe(0);

  write("src/price.ts", "export const price = (litres: number): number => litres * 2 + 0;\n");
  const good = hook("Stop");
  expect([good.status, good.stdout, good.stderr]).toEqual([0, "", ""]);

  write("src/price.ts", 'debugger;\nexport const price = (litres: number): number => litres * 3;\nexport const wrong: number = "text";\n');
  const bad = hook("Stop");
  expect(bad.status).toBe(2);
  expect(bad.stderr).toContain("src/price.ts(3,14): error TS2322");
  expect(bad.stderr).toContain("no-debugger");
  expect(bad.stderr).toContain("expected 6 to be 4");
  expect(bad.stderr).not.toContain("unrelated");
  expect(bad.stderr).not.toContain("reads no env file");
}, 120_000);

it("is connected in every tool, and Claude keeps its permission rules", () => {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  const claude = read(".claude/settings.json");
  const codex = read(".codex/hooks.json");
  const gemini = read(".gemini/settings.json");
  for (const groups of [claude.hooks.SessionStart, claude.hooks.Stop, codex.hooks.SessionStart, codex.hooks.Stop, gemini.hooks.SessionStart, gemini.hooks.AfterAgent]) {
    expect(groups[0].hooks[0].command).toContain("scripts/check-changed.ts");
    expect(groups[0].hooks[0].command).toContain("--hook");
  }
  // Claude and Codex count seconds, Gemini milliseconds.
  expect([claude.hooks.Stop[0].hooks[0].timeout, codex.hooks.Stop[0].hooks[0].timeout, gemini.hooks.AfterAgent[0].hooks[0].timeout]).toEqual([120, 120, 120_000]);
  expect(claude.permissions.deny).toContain("Read(./.env)");
  expect(claude.permissions.ask).toContain("Bash(gh pr merge *)");
});
