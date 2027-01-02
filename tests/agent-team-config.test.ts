import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("shared AI team configuration", () => {
  it("registers every shared role through a thin Codex adapter", () => {
    const briefs = readdirSync(".agents/agents").filter((name) => name.endsWith(".md"));
    expect(readdirSync(".codex/agents").sort()).toEqual(briefs.map((name) => name.replace(".md", ".toml")).sort());
    for (const brief of briefs) {
      const adapter = readFileSync(`.codex/agents/${brief.replace(".md", ".toml")}`, "utf8");
      expect(adapter).toContain(`.agents/agents/${brief}`);
      expect(adapter).toContain('developer_instructions = "');
      expect(realpathSync(`.claude/agents/${brief}`)).toBe(realpathSync(`.agents/agents/${brief}`));
    }
  });

  it("names only risk files that exist, in one list that /develop uses", () => {
    const brief = readFileSync(".agents/agents/reviewer.md", "utf8");
    const list = brief.split("**Risk files.**")[1].split("\n\n")[1];
    const paths = [...list.matchAll(/`([^`]+)`/g)].map(([, path]) => path).filter((path) => /^(src|drizzle|scripts|next\.config)/.test(path) && path !== "src/lib");
    expect(paths).toEqual(expect.arrayContaining(["src/db", "drizzle", "src/domain", "src/app/api", "src/app/admin/portal-auth.ts", "next.config.ts", "src/lib/permissions.ts"]));
    expect(paths.filter((path) => !existsSync(path))).toEqual([]);
    expect(readFileSync(".agents/skills/develop/SKILL.md", "utf8")).toContain("Risk files in `.agents/agents/reviewer.md`");
  });

  it("preserves explicit invocation for restricted skills", () => {
    for (const name of readdirSync(".agents/skills")) {
      expect(realpathSync(`.claude/skills/${name}/SKILL.md`)).toBe(realpathSync(`.agents/skills/${name}/SKILL.md`));
      const skill = readFileSync(`.agents/skills/${name}/SKILL.md`, "utf8");
      if (skill.includes("disable-model-invocation: true")) {
        expect(readFileSync(`.agents/skills/${name}/agents/openai.yaml`, "utf8")).toContain("allow_implicit_invocation: false");
      }
    }
    expect(JSON.parse(readFileSync(".gemini/settings.json", "utf8")).context.fileName).toContain("AGENTS.md");
  });
});
