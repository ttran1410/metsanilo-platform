import { describe, expect, it, vi } from "vitest";
import { verifyOnGitHub, type Tools } from "../scripts/verify-github";

type Run = { databaseId: number; headSha: string; status: string; conclusion: string };
const run = (databaseId: number, conclusion: string, headSha = `old-${databaseId}`): Run => ({ databaseId, headSha, status: conclusion ? "completed" : "in_progress", conclusion });
const generic = { annotation_level: "failure", path: ".github", start_line: 9, title: "", message: "Process completed with exit code 1." };
const broken = { annotation_level: "failure", path: "tests/payments.test.ts", start_line: 42, title: "payments > refuses too much", message: "AssertionError: expected 201 to be 409" };

function tools({ branch = "chore/1-work", dirty = "", pull = { number: 7, state: "OPEN", mergeable: "MERGEABLE" } as object | null, runs = [[run(1, "success", "new")]] as Run[][], annotations = [generic, broken] as object[], jobs = [{ id: 5, name: "tests (1/6)", conclusion: "failure" }, { id: 6, name: "verify", conclusion: "failure" }, { id: 8, name: "build", conclusion: "success" }] } = {}) {
  let now = 0;
  let asked = 0;
  const git = vi.fn((...args: string[]) => args[0] === "branch" ? branch : args[0] === "status" ? dirty : args[0] === "rev-parse" ? "new" : "");
  const gh = vi.fn((...args: string[]): unknown => {
    if (args[0] === "pr") return pull;
    if (args.includes("--log-failed")) return "checks\tStep\t2027-01-01T10:00:00.0000000Z the last line\nchecks\tStep\t2027-01-01T10:00:01.0000000Z ##[error]Process completed with exit code 1.\nchecks\tStep\t2027-01-01T10:00:02.0000000Z Post job cleanup.";
    if (args[0] === "run") return runs[Math.min(asked++, runs.length - 1)];
    if (args[1].includes("/annotations")) return annotations;
    return { jobs };
  });
  const cleanUp = vi.fn();
  return { git, gh, cleanUp, wait: async (ms: number) => { now += ms; }, now: () => now } satisfies Tools & { cleanUp: () => void };
}

describe("verify:github", () => {
  it("pushes without force, waits for the run of this commit, and cleans up when it is green", async () => {
    const t = tools({ runs: [[run(1, "failure")], [run(2, "", "new"), run(1, "failure")], [run(2, "success", "new"), run(1, "failure")]] });
    expect(await verifyOnGitHub(t)).toMatchObject({ code: 0 });
    expect(t.git).toHaveBeenCalledWith("push", "--set-upstream", "origin", "HEAD:refs/heads/chore/1-work");
    expect(t.cleanUp).toHaveBeenCalledOnce();
  });

  it("gives back only the errors, with the place", async () => {
    const t = tools({ runs: [[run(2, "failure", "new")]] });
    const { code, text } = await verifyOnGitHub(t);
    expect(code).toBe(1);
    expect(text).toContain("tests (1/6)");
    expect(text).toContain("tests/payments.test.ts:42");
    expect(text).toContain("expected 201 to be 409");
    expect(text).not.toMatch(/Process completed|build|Stop/);
    expect(t.cleanUp).not.toHaveBeenCalled();
  });

  it("stays green when only a phone fails, and says so", async () => {
    const t = tools({ jobs: [{ id: 5, name: "iPhone (does not block)", conclusion: "failure" }, { id: 6, name: "verify", conclusion: "success" }] });
    const { code, text } = await verifyOnGitHub(t);
    expect(code).toBe(0);
    expect(text).toMatch(/do not block[\s\S]*iPhone[\s\S]*expected 201 to be 409/);
    expect(t.cleanUp).toHaveBeenCalledOnce();
  });

  it("shows the end of the log when GitHub names no place", async () => {
    const { text } = await verifyOnGitHub(tools({ runs: [[run(2, "failure", "new")]], annotations: [generic] }));
    expect(text).toContain("the last line");
    expect(text).not.toMatch(/2027-01-01T10|Post job cleanup/);
  });

  it("asks to stop after three red runs in a row; a cancelled one does not count", async () => {
    const red = [run(5, "failure", "new"), run(4, "cancelled"), run(3, "failure"), run(2, "failure")];
    expect((await verifyOnGitHub(tools({ runs: [red] }))).text).toContain("Stop fixing");
    expect((await verifyOnGitHub(tools({ runs: [[red[0], run(4, "success"), red[2], red[3]]] }))).text).not.toContain("Stop fixing");
  });

  it.each([
    ["main", { branch: "main" }, "branch"],
    ["no branch", { branch: "" }, "branch"],
    ["work that is not committed", { dirty: " M src/a.ts" }, "Commit"],
  ])("refuses %s before it pushes", async (_name, options, reason) => {
    const t = tools(options);
    const { code, text } = await verifyOnGitHub(t);
    expect(code).toBe(1);
    expect(text).toContain(reason);
    expect(t.git.mock.calls.some(([command]) => command === "push")).toBe(false);
  });

  it("says what to do without a pull request, with a conflict, and when GitHub takes too long", async () => {
    expect(await verifyOnGitHub(tools({ pull: null }))).toMatchObject({ code: 1, text: expect.stringContaining("gh pr create --draft") });
    expect(await verifyOnGitHub(tools({ pull: { number: 7, state: "OPEN", mergeable: "CONFLICTING" }, runs: [[]] }))).toMatchObject({ code: 1, text: expect.stringContaining("conflict") });
    expect(await verifyOnGitHub(tools({ runs: [[]] }))).toMatchObject({ code: 2, text: expect.stringContaining("again") });
  });
});
