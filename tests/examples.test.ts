import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { changedExamples, changesSince, exampleProblems, examplesIn, listOf } from "../scripts/examples";

const one = (content: string, file = "tests/orders.test.ts") => examplesIn(file, content);
const messages = (before: string, now: string) => changedExamples(one(before), one(now)).map(({ message }) => message);

describe("finding the approved examples", () => {
  it("reads the titles of tests, tables, loops and groups, without what is filled in", () => {
    expect(one(`
      it("[ORD-01] A pickup keeps no address: it has none", async () => {});
      it.each([["a"]])("[RES-04] Today is refused: %s", () => {});
      for (const when of []) test(\`[PAY-10] Only a manager may: after \${when}\`, () => {});
      test.describe("[PAY-04] Both or none", () => { test("a refused payment", () => {}); });
      it("a test that is no example", () => {});
      log("[ORD-99] not a test");
    `).map(({ id, text, line }) => [id, text, line])).toEqual([
      ["ORD-01", "A pickup keeps no address: it has none", 2],
      ["RES-04", "Today is refused", 3],
      ["PAY-10", "Only a manager may", 4],
      ["PAY-04", "Both or none", 5],
    ]);
  });

  it("lists the steps of a workflow and the preconditions once", () => {
    const list = listOf(one(`
      test("[E2E-02] A delivery", async () => {});
      test("[E2E-01] A pickup", async () => { await test.step("The customer orders", () => {}); await test.step("Staff confirm", () => {}); });
      test("[PAY-10] Ten", () => {});
      test("[PAY-09] Nine", () => {});
    `), ["The season is open"]);
    expect(list.slice(list.indexOf("## Workflows"))).toBe(["## Workflows", "", "Before each one, the shop is ready:", "", "- The season is open", "", "### E2E-01 A pickup", "", "1. The customer orders", "2. Staff confirm", "", "### E2E-02 A delivery", "", "", "## Payments", "", "- **PAY-09** Nine", "- **PAY-10** Ten"].join("\n"));
  });
});

it("refuses an ID that is used twice, switched off or unknown", () => {
  expect(exampleProblems(one('it("[ORD-01] One", () => {});\nit("[ORD-02] Two", () => {});'))).toEqual([]);
  expect(exampleProblems(one('it("[ORD-01] One", () => {});\nit("[ORD-01] Again", () => {});\nit.skip("[PAY-01] Off", () => {});\nit("[XYZ-1] What", () => {});'))).toEqual([
    "[ORD-01] is used 2 times: tests/orders.test.ts:1, tests/orders.test.ts:2. Every example has one test",
    "[PAY-01] is switched off in tests/orders.test.ts:3. The owner approved it, so it must run",
    expect.stringContaining("[XYZ-1] in tests/orders.test.ts:4 has an unknown beginning"),
  ]);
});

it.each([
  ['describe.skip("group", () => { it("[ORD-01] One", () => {}); });'],
  ['test.describe("[ORD-01] One", () => { test.fixme("inside", () => {}); });'],
  ['test("[ORD-01] One", () => { test.skip(); });'],
  ['it.skipIf(true)("[ORD-01] One", () => {});'],
  ['it("[ORD-01] One", { skip: true }, () => {});'],
  ['it.each([1]).skip("[ORD-01] One", () => {});'],
])("sees that an example does not run: %s", (content) => {
  expect(exampleProblems(one(content))).toEqual([expect.stringContaining("[ORD-01] is switched off")]);
});

describe("what changed in the approved examples", () => {
  const before = 'it("[ORD-01] No address", () => { expect(address).toBeNull(); });';

  it("says nothing about the same test, also in another place, or about a new one", () => {
    expect(messages(before, `it("[ORD-02] New", () => {});\n\n${before}`)).toEqual([]);
  });

  it("shows the old and the new words, a test that is gone, and a test that proves something else now", () => {
    expect(messages(before, before.replace("No address", "Any address"))).toEqual(["[ORD-01] says something else.\nBefore: No address\nNow: Any address"]);
    expect(messages(before, before.replace("[ORD-01] ", ""))).toEqual(["[ORD-01] is gone. It said: No address"]);
    expect(messages(before, before.replace("toBeNull", "toBeDefined"))).toEqual(["[ORD-01] says the same, but its test changed. Check that it still proves: No address"]);
  });

  it("sees a case that is gone from the loop around a test", () => {
    const loop = 'for (const when of ["paid", "sent"]) test(`[PAY-10] Only a manager may: ${when}`, () => {});';
    expect(messages(loop, loop.replace(', "sent"', ""))).toEqual(["[PAY-10] says the same, but its test changed. Check that it still proves: Only a manager may"]);
  });

  it("compares the files with an older commit, and knows a test that moved to another file", () => {
    const root = mkdtempSync(join(tmpdir(), "metsanilo-examples-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root });
    const write = (file: string, content: string) => writeFileSync(join(root, "tests", file), content);
    mkdirSync(join(root, "tests"));
    write("moved.test.ts", before);
    write("changed.test.ts", 'it("[PAY-01] Refused", () => {});');
    const ready = (sum: string) => `test.step("The shop is ready", () => { test.step("The day has ${sum}", () => {}); });`;
    mkdirSync(join(root, "e2e/data"), { recursive: true });
    writeFileSync(join(root, "e2e/data/shopIsReady.ts"), ready("20 L"));
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "before");
    rmSync(join(root, "tests/moved.test.ts"));
    write("here.test.ts", before);
    write("changed.test.ts", '\nit("[PAY-01] Accepted", () => {});');
    writeFileSync(join(root, "e2e/data/shopIsReady.ts"), ready("5 L"));
    expect(changesSince(root, "HEAD")).toEqual([
      { file: "e2e/data/shopIsReady.ts", line: 1, message: "[The shop is ready] says something else.\nBefore: What every workflow needs first\nThe day has 20 L\nNow: What every workflow needs first\nThe day has 5 L" },
      { file: "tests/changed.test.ts", line: 2, message: "[PAY-01] says something else.\nBefore: Refused\nNow: Accepted" },
    ]);
  });
});
