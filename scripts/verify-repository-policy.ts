import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { approvedExamples, exampleProblems } from "./examples";

export type PolicyIssue = { level: "error" | "warning"; message: string };

const canonical = "AGENTS.md";
const nestedDirectories = ["scripts", "src/domain", "src/app/api", "src/db"];
const rootDocuments = ["AGENTS.md", "CLAUDE.md", "README.md", "CONTRIBUTING.md", "SECURITY.md"];
const featureMap = "docs/product/features.md";
/** Folders in src/app/admin that are no screen of a feature: shared code, and the page for a wrong address. */
const adminFoldersWithoutFeature = new Set(["shared", "ui", "[...missing]"]);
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

function sourceFiles(rootDir: string, directory: string): string[] {
  const absolute = join(rootDir, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(join(rootDir, path)).isDirectory()) return sourceFiles(rootDir, path);
    return /\.tsx?$/.test(name) ? [path] : [];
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

/** Every admin folder and shop page stands in a table of the feature map, so the map cannot fall behind the code (#1386). */
function checkFeatureMap(rootDir: string, issues: PolicyIssue[]) {
  const map = existsSync(join(rootDir, featureMap)) ? read(rootDir, featureMap) : "";
  const named = new Set(map.split("\n").filter((line) => line.startsWith("|")).flatMap((line) => [...line.matchAll(/`(\/[^`]*)`/g)].map((match) => match[1])));
  const requireFeature = (path: string, where: string) => {
    if (!named.has(where)) issues.push({ level: "error", message: `${path} belongs to no feature: add \`${where}\` to a feature in ${featureMap}` });
  };

  const admin = join(rootDir, "src/app/admin");
  for (const name of existsSync(admin) ? readdirSync(admin) : []) {
    if (statSync(join(admin, name)).isDirectory() && !adminFoldersWithoutFeature.has(name)) requireFeature(`src/app/admin/${name}`, `/admin/${name}`);
  }
  // The language is no part of the address on the map, and a page belongs to the feature of its first folder.
  for (const path of sourceFiles(rootDir, "src/app")) {
    const [, folders] = /^src\/app\/(?:(?:\[locale\]|fi|en)\/)?(.*)page\.tsx$/.exec(path) ?? [];
    if (folders === undefined || (folders && !folders.endsWith("/")) || folders.startsWith("admin/")) continue;
    requireFeature(path, `/${folders.split("/")[0]}`);
  }
}

function sharedAgentFiles(rootDir: string): Array<{ folder: string; entry: string; name: string }> {
  const files: Array<{ folder: string; entry: string; name: string }> = [];
  for (const [folder, suffix] of [[".agents/agents", ".md"], [".agents/skills", ""]] as const) {
    if (!existsSync(join(rootDir, folder))) continue;
    for (const entry of readdirSync(join(rootDir, folder))) {
      if (entry.startsWith(".") || (suffix ? !entry.endsWith(suffix) : !statSync(join(rootDir, folder, entry)).isDirectory())) continue;
      files.push({ folder, entry, name: suffix ? entry.slice(0, -suffix.length) : entry });
    }
  }
  return files;
}

export function collectPolicyIssues(rootDir = dirname(dirname(fileURLToPath(import.meta.url)))): PolicyIssue[] {
  const issues: PolicyIssue[] = exampleProblems(approvedExamples(rootDir)).map((message) => ({ level: "error", message }));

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
    for (const { folder, name } of sharedAgentFiles(rootDir)) {
      if (!content.includes(`\`${name}\``) && !content.includes(`${folder}/${name}/`)) {
        issues.push({ level: "error", message: `${canonical} must name ${folder}/${name} in Working on an issue` });
      }
    }
  }

  // Shared AI files live in .agents/; Claude Code only looks in .claude/, so each one needs a symlink there and nothing else.
  for (const { folder, entry } of sharedAgentFiles(rootDir)) {
    const claudePath = join(rootDir, folder.replace(".agents/", ".claude/"), entry);
    const expected = `../../${folder}/${entry}`;
    let target: string | null = null;
    try {
      target = lstatSync(claudePath).isSymbolicLink() ? readlinkSync(claudePath) : null;
    } catch {
      target = null;
    }
    if (target !== expected) {
      issues.push({ level: "error", message: `${folder.replace(".agents/", ".claude/")}/${entry} must be a symlink to ${expected}` });
    }
  }
  for (const claudeFolder of [".claude/agents", ".claude/skills"]) {
    if (!existsSync(join(rootDir, claudeFolder))) continue;
    for (const entry of readdirSync(join(rootDir, claudeFolder))) {
      if (entry.startsWith(".")) continue;
      if (!lstatSync(join(rootDir, claudeFolder, entry)).isSymbolicLink()) {
        issues.push({ level: "error", message: `${claudeFolder}/${entry} must live in ${claudeFolder.replace(".claude/", ".agents/")} with a symlink here` });
      }
    }
  }

  // Installed skills expect a root GLOSSARY.md and docs/adr/; this repository maps them in docs/agents/domain.md.
  for (const path of ["GLOSSARY.md", "GLOSSARY-MAP.md", "docs/adr"]) {
    if (existsSync(join(rootDir, path))) {
      issues.push({ level: "error", message: `${path} must not exist: use docs/product/glossary.md and docs/decisions/ (docs/agents/domain.md)` });
    }
  }
  // Every pinned skill must be installed, so `npx skills install --frozen-lockfile` and the repository agree.
  if (existsSync(join(rootDir, "skills-lock.json"))) {
    const lock = JSON.parse(read(rootDir, "skills-lock.json")) as { skills?: Record<string, unknown> };
    for (const name of Object.keys(lock.skills ?? {})) {
      if (!existsSync(join(rootDir, ".agents/skills", name, "SKILL.md"))) {
        issues.push({ level: "error", message: `skills-lock.json pins ${name}, but .agents/skills/${name}/SKILL.md is missing` });
      }
    }
  }

  // Reading only OK responses turns every API failure into "not found" and drops the envelope message and correlation ID (#655).
  for (const path of sourceFiles(rootDir, "src/app/admin")) {
    if (/\.ok\s*\?\s*\w+\.json\(\)\s*:\s*null/.test(read(rootDir, path))) {
      issues.push({ level: "error", message: `${path} reads responses with \`response.ok ? response.json() : null\`; use adminRequest or readAdminResponse (src/app/admin/shared/admin-response.ts)` });
    }
  }

  // Every date and time follows `shops.timezone` (#1157). Stories have no shop, so they may name a zone.
  for (const path of sourceFiles(rootDir, "src")) {
    if (!path.endsWith(".stories.tsx") && /Europe\/Helsinki|SHOP_TIMEZONE/.test(read(rootDir, path))) {
      issues.push({ level: "error", message: `${path} names a time zone; use src/domain/shop-time.ts, or src/app/admin/shared/shop-location.ts on an admin screen` });
    }
  }

  checkFeatureMap(rootDir, issues);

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
