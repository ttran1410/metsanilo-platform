import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectPolicyIssues, parseFrontmatter } from "../scripts/verify-repository-policy";

const nested = ["scripts", "src/domain", "src/app/api", "src/db"];

function validRepository(): string {
  const directory = mkdtempSync(join(tmpdir(), "metsanilo-policy-test-"));
  for (const path of nested) {
    mkdirSync(join(directory, path), { recursive: true });
    writeFileSync(join(directory, path, "AGENTS.md"), "rules\n");
    writeFileSync(join(directory, path, "CLAUDE.md"), "@AGENTS.md\n");
  }
  mkdirSync(join(directory, "docs/product"), { recursive: true });
  writeFileSync(join(directory, "src/domain/orders.ts"), "export {};\n");
  writeFileSync(join(directory, "AGENTS.md"), "Local requirements are ignored and private. Completion report: [docs](docs/README.md)\n");
  writeFileSync(join(directory, "CLAUDE.md"), "@AGENTS.md\n");
  writeFileSync(join(directory, ".gitignore"), "/requirements\n");
  writeFileSync(join(directory, "docs/README.md"), "---\nstatus: current\narea: docs\ncode:\nlast_verified: 2026-12-19\n---\n\n[orders](product/orders.md#rules)\n");
  writeFileSync(join(directory, "docs/product/orders.md"), "---\nstatus: current\narea: orders\ncode:\n  - src/domain/orders.ts\nlast_verified: 2026-12-19\n---\n\n# Orders\n");
  return directory;
}

function errors(directory: string): string[] {
  return collectPolicyIssues(directory).filter((issue) => issue.level === "error").map((issue) => issue.message);
}

describe("repository instruction policy", () => {
  it("passes on this repository", () => {
    expect(errors(join(import.meta.dirname, ".."))).toEqual([]);
  });

  it("passes on a minimal valid repository", () => {
    const directory = validRepository();
    try {
      expect(errors(directory)).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires CLAUDE.md to import AGENTS.md, and the private requirements and completion report rules", () => {
    const directory = validRepository();
    try {
      writeFileSync(join(directory, "CLAUDE.md"), "Read AGENTS.md before changing files.\n");
      writeFileSync(join(directory, "AGENTS.md"), "# incomplete\n");
      writeFileSync(join(directory, ".gitignore"), "node_modules\n");
      expect(errors(directory)).toEqual(expect.arrayContaining([
        "CLAUDE.md must exist and contain the line @AGENTS.md",
        "AGENTS.md must state that local requirements are private and non-authoritative",
        "AGENTS.md must define a completion report contract",
        ".gitignore must keep /requirements private",
      ]));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("detects broken links and invalid doc frontmatter", () => {
    const directory = validRepository();
    try {
      writeFileSync(join(directory, "docs/product/stale.md"), "---\nstatus: maybe\narea: orders\ncode:\n  - src/domain/gone.ts\nlast_verified: soon\n---\n\nSee [missing](missing.md) and `[code](ignored.md)`.\n");
      writeFileSync(join(directory, "docs/product/bare.md"), "# No frontmatter\n");
      expect(errors(directory)).toEqual(expect.arrayContaining([
        "docs/product/stale.md frontmatter status must be current, future, or historical",
        "docs/product/stale.md frontmatter needs last_verified: YYYY-MM-DD",
        "docs/product/stale.md lists missing code path src/domain/gone.ts",
        "docs/product/stale.md links to missing missing.md",
        "docs/product/bare.md has no frontmatter (status, area, code, last_verified)",
      ]));
      expect(errors(directory)).not.toContain("docs/product/stale.md links to missing ignored.md");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("parses code lists with comments", () => {
    const frontmatter = parseFrontmatter("---\nstatus: current # note\ncode:\n  - a.ts   # why\n  - b.ts\nlast_verified: 2026-12-19\n---\n");
    expect(frontmatter?.fields.get("status")).toBe("current");
    expect(frontmatter?.code).toEqual(["a.ts", "b.ts"]);
  });
});
