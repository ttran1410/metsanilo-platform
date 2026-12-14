import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { rmSync } from "node:fs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function runReminder(health: "ok" | "failed", existingIssue: boolean) {
  const root = mkdtempSync(join(tmpdir(), "turso-reminder-"));
  roots.push(root);
  mkdirSync(join(root, "ops"));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "ops/turso-token-rotation.json"), JSON.stringify({ database: "metsanilo-production", expiresAt: "2026-12-12T00:00:00Z", rotateBeforeDays: 14 }));
  const workflow = readFileSync(join(import.meta.dirname, "../.github/workflows/turso-token-rotation-reminder.yml"), "utf8");
  const script = workflow.split("        run: |\n")[1].split("\n").map((line) => line.replace(/^          /, "")).join("\n");
  writeFileSync(join(root, "bin/date"), '#!/bin/sh\nif [ "$1" = "-d" ]; then if [ "$TEST_HEALTH" = "ok" ]; then echo 4102444800; else echo 1000000; fi; else echo 3000000; fi\n', { mode: 0o755 });
  writeFileSync(join(root, "bin/curl"), '#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\nshift\nout="$1"\nif [ "$TEST_HEALTH" = "ok" ]; then printf \'{"status":"ok"}\' > "$out"; printf 200; else printf \'{"status":"not_ready"}\' > "$out"; printf 503; fi\n', { mode: 0o755 });
  writeFileSync(join(root, "bin/gh"), '#!/bin/sh\nif [ "$2" = "list" ]; then if [ "$TEST_EXISTING" = "yes" ]; then printf \'[{"number":312,"title":"Turso token rotation: metsanilo-production"}]\'; else printf \'[]\'; fi; exit; fi\nprintf "%s %s\\n" "$2" "$3" > "$TEST_GH_LOG"\nwhile [ "$#" -gt 0 ]; do if [ "$1" = "--body-file" ]; then shift; cat "$1" >> "$TEST_GH_LOG"; exit; fi; shift; done\n', { mode: 0o755 });
  const log = join(root, "gh.log");
  const output = execFileSync("bash", ["-c", script], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, VERCEL_TOKEN: "", VERCEL_PROJECT_ID: "", TEST_HEALTH: health, TEST_EXISTING: existingIssue ? "yes" : "no", TEST_GH_LOG: log },
  });
  return { output, log: readFileSyncIfExists(log) };
}

function readFileSyncIfExists(path: string) {
  try { return readFileSync(path, "utf8"); } catch { return ""; }
}

it("does not alert for optional missing Vercel secrets when the other checks pass", () => {
  const result = runReminder("ok", false);
  expect(result.output).toContain("Turso token check OK");
  expect(result.log).toBe("");
});

it("refreshes the existing issue with current reasons and real newlines", () => {
  const result = runReminder("failed", true);
  expect(result.log).toContain("edit 312\n");
  expect(result.log).toContain("- token metadata expires");
  expect(result.log).toContain("- production health check failed (HTTP 503)\n");
  expect(result.log).not.toContain("repository secrets");
});
