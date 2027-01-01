import { expect, it } from "vitest";
import { endOfLog, errorsOnly } from "../scripts/errors-only";

it("keeps the line that failed and leaves out what passed", () => {
  const output = ["> metsanilo@0.0.8 test", "> playwright test", "  ✓  1 [api] › payments", "\u001b[31m  1) [phone] › take-payment\u001b[39m", "    22 |   const a = 1;", "  > 23 |   await expect(total).toBe(5);", "> 23 |   await expect(total).toBe(5);"].join("\n");
  expect(errorsOnly(output).split("\n")).toEqual(["1) [phone] › take-payment", "    22 |   const a = 1;", "  > 23 |   await expect(total).toBe(5);", "> 23 |   await expect(total).toBe(5);"]);
});

it("shortens a long output in the middle", () => {
  const lines = errorsOnly(Array.from({ length: 50 }, (_, index) => `line ${index}`).join("\n"), 10).split("\n");
  expect(lines).toHaveLength(11);
  expect([lines[0], lines[5], lines[10]]).toEqual(["line 0", "… 40 more lines", "line 49"]);
});

it("finds the error in GitHub's log before the lines of its own cleaning up", () => {
  const line = (text: string) => `checks\tUNKNOWN STEP\t2027-01-01T12:39:40.8270887Z ${text}`;
  const log = [line("POLICY CHECK"), line("^[[31m[FAIL] docs/a.md: broken link^[[39m"), "checks\tUNKNOWN STEP\t  on line 3", line("##[error]Process completed with exit code 1."), line("Post job cleanup."), line("[command]/usr/bin/git config")].join("\n");
  expect(endOfLog(log)).toBe("POLICY CHECK\n[FAIL] docs/a.md: broken link\n  on line 3");
});
