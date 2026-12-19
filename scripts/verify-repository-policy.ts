import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export type PolicyIssue = { level: "error" | "warning"; message: string };

const canonical = "AGENTS.md";
const nestedDirectories = ["scripts", "src/domain", "src/app/api", "src/db"];
const rootDocuments = ["AGENTS.md", "CLAUDE.md", "README.md", "CONTRIBUTING.md", "SECURITY.md"];
const statuses = new Set(["current", "future", "historical"]);

function read(rootDir: string, path: string): string {
  return readFileSync(join(rootDir, path), "utf8");
}

function markdownFiles(rootDir: string, directory: string): string[] {
  const absolute = join(rootDir, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(join(rootDir, path)).isDirectory()) return markdownFiles(rootDir, path);
    return name.endsWith(".md") ? [path] : [];
  });
}

type Frontmatter = { fields: Map<string, string>; code: string[] };

export function parseFrontmatter(content: string): Frontmatter | undefined {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  if (!match) return undefined;
  const fields = new Map<string, string>();
  const code: string[] = [];
  let inCode = false;
  for (const line of match[1].split("\n")) {
    const item = /^\s+-\s+(.+?)\s*(?:#.*)?$/.exec(line);
    if (inCode && item) {
      code.push(item[1]);
      continue;
    }
    const field = /^([a-z_]+):\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (field) {
      fields.set(field[1], field[2]);
      inCode = field[1] === "code";
    }
  }
  return { fields, code };
}

function checkFrontmatter(rootDir: string, path: string, content: string, issues: PolicyIssue[]) {
  const frontmatter = parseFrontmatter(content);
  if (!frontmatter) {
    issues.push({ level: "error", message: `${path} has no frontmatter (status, area, code, last_verified)` });
    return;
  }
  const status = frontmatter.fields.get("status");
  if (!status || !statuses.has(status)) issues.push({ level: "error", message: `${path} frontmatter status must be current, future, or historical` });
  if (!frontmatter.fields.get("area")) issues.push({ level: "error", message: `${path} frontmatter needs an area` });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(frontmatter.fields.get("last_verified") ?? "")) issues.push({ level: "error", message: `${path} frontmatter needs last_verified: YYYY-MM-DD` });
  if (!frontmatter.fields.has("code")) issues.push({ level: "error", message: `${path} frontmatter needs a code list (may be empty for roadmap docs)` });
  for (const codePath of frontmatter.code) {
    if (!existsSync(join(rootDir, codePath))) issues.push({ level: "error", message: `${path} lists missing code path ${codePath}` });
  }
}

function checkLinks(rootDir: string, path: string, content: string, issues: PolicyIssue[]) {
  const prose = content.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  for (const match of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (/^(?:[a-z]+:|#)/i.test(target)) continue;
    const file = target.replace(/#.*$/, "").replace(/:\d+$/, "");
    if (!file) continue;
    if (!existsSync(join(rootDir, dirname(path), file))) issues.push({ level: "error", message: `${path} links to missing ${target}` });
  }
}

export function collectPolicyIssues(rootDir = dirname(dirname(fileURLToPath(import.meta.url)))): PolicyIssue[] {
  const issues: PolicyIssue[] = [];

  for (const path of [canonical, ...nestedDirectories.map((directory) => `${directory}/AGENTS.md`)]) {
    if (!existsSync(join(rootDir, path))) issues.push({ level: "error", message: `${path} is missing` });
  }

  // Claude Code reads CLAUDE.md instead of AGENTS.md, so each must import it.
  for (const path of ["CLAUDE.md", ...nestedDirectories.map((directory) => `${directory}/CLAUDE.md`)]) {
    if (!existsSync(join(rootDir, path)) || !read(rootDir, path).split("\n").some((line) => line.trim() === "@AGENTS.md")) {
      issues.push({ level: "error", message: `${path} must exist and contain the line @AGENTS.md` });
    }
  }

  if (existsSync(join(rootDir, canonical))) {
    const content = read(rootDir, canonical);
    if (!/completion report/i.test(content)) {
      issues.push({ level: "error", message: `${canonical} must define a completion report contract` });
    }
    // Codex loads only AGENTS.md files between the root and its start directory, so the root must point to every nested file.
    for (const directory of nestedDirectories) {
      if (!content.includes(`](${directory}/AGENTS.md)`)) {
        issues.push({ level: "error", message: `${canonical} must link ${directory}/AGENTS.md under Directory rules` });
      }
    }
    // Tools other than Claude Code learn the agent team only from AGENTS.md, so every role and workflow must be named there.
    for (const [folder, suffix] of [[".claude/agents", ".md"], [".claude/skills", ""]] as const) {
      if (!existsSync(join(rootDir, folder))) continue;
      for (const entry of readdirSync(join(rootDir, folder))) {
        if (entry.startsWith(".") || (suffix ? !entry.endsWith(suffix) : !statSync(join(rootDir, folder, entry)).isDirectory())) continue;
        const name = suffix ? entry.slice(0, -suffix.length) : entry;
        if (!content.includes(`\`${name}\``) && !content.includes(`${folder}/${name}/`)) {
          issues.push({ level: "error", message: `${canonical} must name ${folder}/${entry} in Working on an issue` });
        }
      }
    }
  }

  const documents = [
    ...rootDocuments.filter((path) => existsSync(join(rootDir, path))),
    ...nestedDirectories.map((directory) => `${directory}/AGENTS.md`).filter((path) => existsSync(join(rootDir, path))),
    ...markdownFiles(rootDir, "docs"),
  ];
  for (const path of documents) {
    const content = read(rootDir, path);
    checkLinks(rootDir, path, content, issues);
    if (path.startsWith("docs/")) checkFrontmatter(rootDir, relative(rootDir, join(rootDir, path)), content, issues);
  }

  return issues;
}

export function main(): void {
  const issues = collectPolicyIssues();
  console.info("POLICY CHECK");
  for (const issue of issues) console.info(`[${issue.level.toUpperCase()}] ${issue.message}`);
  if (issues.some((issue) => issue.level === "error")) process.exitCode = 1;
  else console.info("[PASS] Agent instructions and docs are structurally valid.");
}

if (process.argv[1] && process.argv[1].endsWith("/scripts/verify-repository-policy.ts")) main();
