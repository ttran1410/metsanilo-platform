import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  writeFileSync(join(directory, "AGENTS.md"), `Completion report: [docs](docs/README.md)\n${nested.map((path) => `[rules](${path}/AGENTS.md)`).join("\n")}\n`);
  writeFileSync(join(directory, "CLAUDE.md"), "@AGENTS.md\n");
  writeFileSync(join(directory, "docs/README.md"), "---\nstatus: current\narea: docs\ncode:\nlast_verified: 2026-12-19\n---\n\n[orders](product/orders.md#rules)\n");
  writeFileSync(join(directory, "docs/product/orders.md"), "---\nstatus: current\narea: orders\ncode:\n  - src/domain/orders.ts\nlast_verified: 2026-12-19\n---\n\n# Orders\n");
  writeFileSync(join(directory, "docs/product/features.md"), "---\nstatus: current\narea: product\ncode:\nlast_verified: 2027-01-01\n---\n\n| Feature | Where |\n|---|---|\n| Orders | `/`, `/reviews`, `/privacy`, `/admin/orders` |\n");
  return directory;
}

function addSharedAgentFiles(directory: string) {
  mkdirSync(join(directory, ".agents/agents"), { recursive: true });
  mkdirSync(join(directory, ".agents/skills/develop"), { recursive: true });
  mkdirSync(join(directory, ".claude/agents"), { recursive: true });
  mkdirSync(join(directory, ".claude/skills"), { recursive: true });
  writeFileSync(join(directory, ".agents/agents/reviewer.md"), "---\nname: reviewer\n---\n");
  writeFileSync(join(directory, ".agents/skills/develop/SKILL.md"), "---\nname: develop\n---\n");
  symlinkSync("../../.agents/agents/reviewer.md", join(directory, ".claude/agents/reviewer.md"));
  symlinkSync("../../.agents/skills/develop", join(directory, ".claude/skills/develop"));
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

  it("requires CLAUDE.md to import AGENTS.md and a completion report contract", () => {
    const directory = validRepository();
    try {
      writeFileSync(join(directory, "CLAUDE.md"), "Read AGENTS.md before changing files.\n");
      writeFileSync(join(directory, "AGENTS.md"), "# incomplete\n");
      expect(errors(directory)).toEqual(expect.arrayContaining([
        "CLAUDE.md must exist and contain the line @AGENTS.md",
        "AGENTS.md must define a completion report contract",
      ]));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires AGENTS.md to link nested rules and name every agent role and workflow", () => {
    const directory = validRepository();
    try {
      addSharedAgentFiles(directory);
      writeFileSync(join(directory, "AGENTS.md"), "Completion report.\n[rules](scripts/AGENTS.md)\n");
      expect(errors(directory)).toEqual(expect.arrayContaining([
        "AGENTS.md must link src/domain/AGENTS.md under Directory rules",
        "AGENTS.md must name .agents/agents/reviewer in Working on an issue",
        "AGENTS.md must name .agents/skills/develop in Working on an issue",
      ]));
      expect(errors(directory)).not.toContain("AGENTS.md must link scripts/AGENTS.md under Directory rules");
      writeFileSync(join(directory, "AGENTS.md"), `Completion report.\n${nested.map((path) => `[rules](${path}/AGENTS.md)`).join("\n")}\nRole \`reviewer\`, steps in [develop](.agents/skills/develop/SKILL.md).\n`);
      expect(errors(directory)).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires shared AI files in .agents with only symlinks in .claude", () => {
    const directory = validRepository();
    try {
      addSharedAgentFiles(directory);
      writeFileSync(join(directory, "AGENTS.md"), `Completion report.\n${nested.map((path) => `[rules](${path}/AGENTS.md)`).join("\n")}\n\`reviewer\` \`develop\` \`triage\`\n`);
      rmSync(join(directory, ".claude/agents/reviewer.md"));
      writeFileSync(join(directory, ".claude/agents/triage.md"), "---\nname: triage\n---\n");
      expect(errors(directory)).toEqual(expect.arrayContaining([
        ".claude/agents/reviewer.md must be a symlink to ../../.agents/agents/reviewer.md",
        ".claude/agents/triage.md must live in .agents/agents with a symlink here",
      ]));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects the installed skills' default glossary and ADR paths and unpinned lock entries", () => {
    const directory = validRepository();
    try {
      writeFileSync(join(directory, "GLOSSARY.md"), "# Glossary\n");
      mkdirSync(join(directory, "docs/adr"), { recursive: true });
      writeFileSync(join(directory, "skills-lock.json"), JSON.stringify({ skills: { tdd: {} } }));
      expect(errors(directory)).toEqual(expect.arrayContaining([
        "GLOSSARY.md must not exist: use docs/product/glossary.md and docs/decisions/ (docs/agents/domain.md)",
        "docs/adr must not exist: use docs/product/glossary.md and docs/decisions/ (docs/agents/domain.md)",
        "skills-lock.json pins tdd, but .agents/skills/tdd/SKILL.md is missing",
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

  it("rejects admin code that turns every failed response into null (#655)", () => {
    const directory = validRepository();
    try {
      mkdirSync(join(directory, "src/app/admin/orders"), { recursive: true });
      writeFileSync(join(directory, "src/app/admin/orders/loader.tsx"), "fetch(path).then((response) => response.ok ? response.json() : null);\n");
      writeFileSync(join(directory, "src/app/admin/orders/reader.ts"), "fetch(path).then((r) => (r.ok ? readAdminResponse(r) : null));\n");
      expect(errors(directory)).toEqual([
        "src/app/admin/orders/loader.tsx reads responses with `response.ok ? response.json() : null`; use adminRequest or readAdminResponse (src/app/admin/shared/admin-response.ts)",
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects a time zone written in the application code (#1157)", () => {
    const directory = validRepository();
    try {
      mkdirSync(join(directory, "src/app/admin"), { recursive: true });
      writeFileSync(join(directory, "src/app/admin/clock.ts"), 'export const zone = "Europe/Helsinki";\n');
      writeFileSync(join(directory, "src/app/admin/clock.stories.tsx"), 'export const zone = "Europe/Helsinki";\n');
      expect(errors(directory)).toEqual(["src/app/admin/clock.ts names a time zone; use src/domain/shop-time.ts, or src/app/admin/shared/shop-location.ts on an admin screen"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("requires every admin folder and shop page to belong to a feature on the map (#1386)", () => {
    const directory = validRepository();
    const addPage = (path: string) => {
      mkdirSync(join(directory, path), { recursive: true });
      writeFileSync(join(directory, path, "page.tsx"), "export {};\n");
    };
    try {
      for (const path of ["src/app", "src/app/[locale]", "src/app/[locale]/reviews/write", "src/app/en/privacy", "src/app/admin", "src/app/admin/orders/[id]", "src/app/admin/[...missing]"]) addPage(path);
      for (const path of ["src/app/admin/shared", "src/app/admin/ui", "src/app/[locale]/_shop"]) mkdirSync(join(directory, path), { recursive: true });
      expect(errors(directory)).toEqual([]);

      for (const path of ["src/app/admin/vouchers", "src/app/[locale]/gifts/[token]", "src/app/fi/lahjat"]) addPage(path);
      // A path outside a table names no feature.
      appendFileSync(join(directory, "docs/product/features.md"), "\nNot yet: `/admin/vouchers`\n");
      const message = (path: string, where: string) => `${path} belongs to no feature: add \`${where}\` to a feature in docs/product/features.md`;
      expect(errors(directory).sort()).toEqual([
        message("src/app/[locale]/gifts/[token]/page.tsx", "/gifts"),
        message("src/app/admin/vouchers", "/admin/vouchers"),
        message("src/app/fi/lahjat/page.tsx", "/lahjat"),
      ]);

      rmSync(join(directory, "docs/product/features.md"));
      expect(errors(directory)).toContain(message("src/app/admin/orders", "/admin/orders"));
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
