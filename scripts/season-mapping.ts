import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { createDatabaseConnection } from "../src/db/client";
import { users } from "../src/db/schema";
import { DomainError } from "../src/domain/errors";
import { applySeasonMapping, previewSeasonMapping, undoSeasonMapping } from "../src/domain/season-mapping";
import { normalizeEmail } from "../src/lib/email";
import { validateDatabaseEnvironment } from "../src/lib/env";

const usage = `Usage:
  --preview --write-plan=<new file>            report and write a suggested plan to review
  --preview --plan=<file>                      recheck a plan after editing it
  --apply --plan=<file> --actor=<staff email>  write <file>.undo-<time>.json, then apply the confirmed groups`;

const { values: args } = parseArgs({
  options: {
    preview: { type: "boolean", default: false },
    apply: { type: "boolean", default: false },
    plan: { type: "string" },
    "write-plan": { type: "string" },
    actor: { type: "string" },
  },
});
const { plan: planPath, "write-plan": newPlanPath, actor: actorEmail } = args;
const validArguments = args.preview !== args.apply
  && (args.apply ? planPath && actorEmail && !newPlanPath : Boolean(planPath) !== Boolean(newPlanPath) && !actorEmail);
if (!validArguments) throw new Error(usage);

const preflight = validateDatabaseEnvironment({ production: process.env.NODE_ENV === "production" || process.env.RELEASE_PREFLIGHT === "true" });
if (!preflight.ok) throw new Error(`Environment preflight failed: ${preflight.errors.join("; ")}`);
const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token, SHOP_ID: shopId } = preflight.config;
const target = url.startsWith("file:") ? url : new URL(url).host;

const readPlan = () => JSON.parse(readFileSync(planPath!, "utf8")) as unknown;
// "wx" refuses to overwrite a plan someone may already have reviewed.
const writePlan = (path: string, plan: unknown) => writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`, { flag: "wx" });
const print = (report: object) => console.log(JSON.stringify({ target, shopId, ...report }, null, 2));

const { database, close } = createDatabaseConnection(url, token);
try {
  if (args.preview) {
    const { plan, ...report } = await previewSeasonMapping(database, planPath ? readPlan() : undefined);
    if (newPlanPath) writePlan(newPlanPath, plan);
    print({ mode: "preview", planFile: planPath ?? newPlanPath, ...report });
  } else {
    const [actor] = await database.select({ id: users.id }).from(users)
      .where(and(eq(users.shopId, shopId), eq(users.active, true), eq(sql`lower(${users.email})`, normalizeEmail(actorEmail!))));
    if (!actor) throw new Error("--actor must be the email of an active user of this shop");
    const plan = readPlan();
    const undo = undoSeasonMapping(plan);
    const undoFile = undo ? `${planPath}.undo-${Date.now()}.json` : null;
    // Written before the first commit, so a run that fails partway is still reversible.
    if (undoFile) writePlan(undoFile, undo);
    const report = await applySeasonMapping(database, plan, actor.id);
    print({ mode: "apply", planFile: planPath, undoFile, ...report });
    if (report.stopped || report.results.some((result) => result.state === "BLOCKED")) process.exitCode = 1;
  }
} catch (error) {
  if (!(error instanceof DomainError)) throw error;
  console.error(JSON.stringify({ error: error.code, message: error.message, fieldErrors: error.fieldErrors, detail: error.detail }, null, 2));
  process.exitCode = 1;
} finally {
  close();
}
