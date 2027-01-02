import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * The examples the owner approved (#1389). Each is a test whose title starts with its ID, such as "[ORD-01] …".
 * `npm run examples` prints them, so nobody keeps a second list.
 */
export type Example = { id: string; text: string; /** What a workflow does, one after another. */ steps: string[]; file: string; line: number; /** The whole test, to see that it changed. */ code: string; /** It, a group around it or a test inside it does not run. */ off: boolean };

const FEATURES: Record<string, string> = { E2E: "Workflows", RES: "Reservations", ORD: "Orders", PAY: "Payments", CUS: "Customers", PICK: "Pickers", DAY: "Daily work", ALERT: "Dashboard and alerts", REP: "Reports", USR: "Users and their rights", PRIV: "Customers' data", CAT: "Berries, sizes and prices", REV: "Reviews", SEA: "Seasons", SHOP: "Reserving in the new look", LNK: "What one feature does to another" };
const TESTS = ["tests/**/*.test.{ts,tsx}", "e2e/tests/**/*.spec.ts"];
const READY = "e2e/data/shopIsReady.ts";
const ID = /^\[([A-Z0-9]+-\d+)\]\s+(.+)$/s;

/** The words of a title, without what a table or a loop adds at the end: "…: %s", "…: ${name}". */
function words(node: ts.Node | undefined) {
  if (!node) return undefined;
  if (ts.isTemplateExpression(node)) return node.head.text.replace(/:[^:]*$/, "").trim();
  return ts.isStringLiteralLike(node) ? node.text.replace(/:\s*%s.*$/s, "").trim() : undefined;
}

/** Every call in the code, from top to bottom. */
function calls(root: ts.Node) {
  const found: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}
const RUN = /^(?:it|test|describe)\b/;
const OFF = /^(?:it|test|describe)\b.*\.(?:skip|skipIf|runIf|todo|fixme|fails?)\b/s;
function isOff(call: ts.CallExpression, source: ts.SourceFile) {
  const around: ts.CallExpression[] = [];
  for (let node: ts.Node = call.parent; node; node = node.parent) if (ts.isCallExpression(node)) around.push(node);
  return [...around, ...calls(call)].some(({ expression, arguments: given }) => OFF.test(expression.getText(source)) || (RUN.test(expression.getText(source)) && given.some((options) => ts.isObjectLiteralExpression(options) && /\b(?:skip|todo|fails)\s*:\s*(?!false)/.test(options.getText(source)))));
}
/** The test with the loop around it: the loop holds the cases. */
function withLoop(call: ts.CallExpression) {
  let whole: ts.Node = call;
  for (let node: ts.Node = call.parent; node; node = node.parent) if (ts.isForOfStatement(node)) whole = node;
  return whole;
}
const stepsIn = (root: ts.Node, source: ts.SourceFile) => calls(root).filter(({ expression }) => expression.getText(source) === "test.step").map((call) => words(call.arguments[0])!);
const parse = (file: string, content: string) => ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

export function examplesIn(file: string, content: string): Example[] {
  if (!/["'`]\[[A-Z0-9]+-\d+\]/.test(content)) return [];
  const source = parse(file, content);
  return calls(source).flatMap((call) => {
    const [, id, text] = ID.exec(words(call.arguments[0]) ?? "") ?? [];
    const run = call.expression.getText(source);
    if (!id || !RUN.test(run)) return [];
    return [{ id, text, steps: stepsIn(call, source), file, line: source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1, code: withLoop(call).getText(source), off: isOff(call, source) }];
  });
}

export const approvedExamples = (root: string) => globSync(TESTS, { cwd: root }).sort().flatMap((file) => examplesIn(file, readFileSync(join(root, file), "utf8")));

/** What every workflow needs first, in the form of an example, so that a change of it is seen too. */
function readyIn(content: string): Example {
  const source = parse(READY, content);
  // The first step only holds the others.
  return { id: "The shop is ready", text: "What every workflow needs first", steps: stepsIn(source, source).slice(1), file: READY, line: 1, code: content, off: false };
}

/** What is wrong in any case, whatever changed. */
export function exampleProblems(examples: Example[]) {
  const places = Map.groupBy(examples, ({ id }) => id);
  return [
    ...[...places].filter(([, same]) => same.length > 1).map(([id, same]) => `[${id}] is used ${same.length} times: ${same.map(({ file, line }) => `${file}:${line}`).join(", ")}. Every example has one test`),
    ...examples.filter(({ off }) => off).map(({ id, file, line }) => `[${id}] is switched off in ${file}:${line}. The owner approved it, so it must run`),
    ...examples.filter(({ id }) => !(id.split("-")[0] in FEATURES)).map(({ id, file, line }) => `[${id}] in ${file}:${line} has an unknown beginning. Use ${Object.keys(FEATURES).join(", ")}, or add one to scripts/examples.ts`),
  ];
}

/** What the owner approved before and is different now. */
export function changedExamples(before: Example[], now: Example[]) {
  return before.flatMap((old) => {
    const same = now.find(({ id }) => id === old.id);
    if (!same) return [{ file: old.file, line: 1, message: `[${old.id}] is gone. It said: ${old.text}` }];
    const was = [old.text, ...old.steps].join("\n");
    const is = [same.text, ...same.steps].join("\n");
    if (was !== is) return [{ file: same.file, line: same.line, message: `[${old.id}] says something else.\nBefore: ${was}\nNow: ${is}` }];
    return same.code === old.code ? [] : [{ file: same.file, line: same.line, message: `[${old.id}] says the same, but its test changed. Check that it still proves: ${old.text}` }];
  });
}

/** Compares with an older commit. Only files that changed can hold a changed example. */
export function changesSince(root: string, commit: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // Without renames a moved file is an old one that is gone and a new one, so both are read.
  const changed = git("diff", "--name-only", "--no-renames", "--diff-filter=MD", commit, "--", "tests", "e2e/tests", READY).split("\n").filter((file) => file === READY || /\.(?:test|spec)\.tsx?$/.test(file));
  const before = changed.flatMap((file) => file === READY ? [readyIn(git("show", `${commit}:${file}`))] : examplesIn(file, git("show", `${commit}:${file}`)));
  const ready = existsSync(join(root, READY)) ? [readyIn(readFileSync(join(root, READY), "utf8"))] : [];
  return changedExamples(before, [...approvedExamples(root), ...ready]);
}

export function listOf(examples: Example[], ready: string[]) {
  const lines = ["# Approved examples", "", "Printed from the tests by `npm run examples`."];
  for (const [prefix, feature] of Object.entries(FEATURES)) {
    const own = examples.filter(({ id }) => id.startsWith(`${prefix}-`)).sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
    if (own.length === 0) continue;
    lines.push("", `## ${feature}`, "");
    if (prefix !== "E2E") lines.push(...own.map(({ id, text }) => `- **${id}** ${text}`));
    else {
      lines.push("Before each one, the shop is ready:", "", ...ready.map((step) => `- ${step}`));
      for (const { id, text, steps } of own) lines.push("", `### ${id} ${text}`, "", ...steps.map((step, index) => `${index + 1}. ${step}`));
    }
  }
  return lines.join("\n");
}

function main() {
  const root = process.cwd();
  console.info(listOf(approvedExamples(root), readyIn(readFileSync(join(root, READY), "utf8")).steps));
}

if (process.argv[1]?.endsWith("/scripts/examples.ts")) main();
