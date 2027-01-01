import { stripVTControlCharacters } from "node:util";

/** What an AI tool must read to fix it: without colours, tests that passed and npm's own lines, and not too long. */
export function errorsOnly(output: string, maxLines = 120): string {
  // In `> 23 | await expect(…)` the sign marks the line that failed, so that one stays.
  const lines = stripVTControlCharacters(output).split("\n").filter((line) => !/^\s*(?:✓|ok\b)|^> (?!\s*\d+\s*\|)/.test(line));
  if (lines.length <= maxLines) return lines.join("\n").trim();
  const half = Math.floor(maxLines / 2);
  return [...lines.slice(0, half), `… ${lines.length - 2 * half} more lines`, ...lines.slice(-half)].join("\n").trim();
}

/** The end of GitHub's log of a red job, up to the error: after it come about 20 lines of GitHub's own cleaning up. */
export function endOfLog(log: string, maxLines = 40): string {
  // gh writes colours as the text `^[[31m`, and puts the job, the step and mostly the time before each line.
  const lines = stripVTControlCharacters(log.replaceAll("^[[", "\u001b[")).split("\n")
    .map((line) => line.replace(/^[^\t]*\t[^\t]*\t/, "").replace(/^\uFEFF?\d{4}-\d\d-\d\dT\S+Z ?/, ""));
  const error = lines.findLastIndex((line) => line.startsWith("##[error]Process completed"));
  return lines.slice(0, error === -1 ? undefined : error).slice(-maxLines).join("\n").trim();
}
