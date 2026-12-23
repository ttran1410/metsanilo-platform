import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { createDatabaseConnection } from "../src/db/client";
import { users } from "../src/db/schema";
import { checkSeasonCutover, closeLegacyDays, findIncompatibleClient, previewLegacyDays } from "../src/domain/season-cutover";
import { normalizeEmail } from "../src/lib/email";
import { validateDatabaseEnvironment } from "../src/lib/env";

const usage = `Usage:
  --check [--live-url=<site>]                       read-only; exits 1 while anything blocks the cutover
  --close-legacy-days --preview                     list the future days without a harvest that can still sell
  --close-legacy-days --apply --actor=<staff email> close them; safe to run again
A remote database also needs --live-url for --check.`;

const { values: args } = parseArgs({
  options: {
    check: { type: "boolean", default: false },
    "live-url": { type: "string" },
    "close-legacy-days": { type: "boolean", default: false },
    preview: { type: "boolean", default: false },
    apply: { type: "boolean", default: false },
    actor: { type: "string" },
  },
});
const validArguments = args.check
  ? !args["close-legacy-days"] && !args.preview && !args.apply && !args.actor
  : args["close-legacy-days"] && args.preview !== args.apply && Boolean(args.actor) === args.apply && !args["live-url"];
if (!validArguments) throw new Error(usage);

const preflight = validateDatabaseEnvironment({ production: process.env.NODE_ENV === "production" || process.env.RELEASE_PREFLIGHT === "true" });
if (!preflight.ok) throw new Error(`Environment preflight failed: ${preflight.errors.join("; ")}`);
const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token, SHOP_ID: shopId } = preflight.config;
const local = url.startsWith("file:");
if (args.check && !local && !args["live-url"]) throw new Error(usage);
const print = (report: object) => console.log(JSON.stringify({ target: local ? url : new URL(url).host, shopId, ...report }, null, 2));

async function checkLiveClient(site: string) {
  const expected = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const health = await fetch(new URL("/api/health", site)).then((response) => response.json()).catch(() => null);
  return findIncompatibleClient(health, expected);
}

const { database, close } = createDatabaseConnection(url, token);
try {
  if (args.check) {
    const report = await checkSeasonCutover(database);
    const incompatible = args["live-url"] ? await checkLiveClient(args["live-url"]) : null;
    const blockers = incompatible ? [incompatible, ...report.blockers] : report.blockers;
    print({ mode: "check", ...report, ready: blockers.length === 0, blockers });
    if (blockers.length) process.exitCode = 1;
  } else if (args.preview) {
    print({ mode: "preview", days: await previewLegacyDays(database) });
  } else {
    const [actor] = await database.select({ id: users.id }).from(users)
      .where(and(eq(users.shopId, shopId), eq(users.active, true), eq(sql`lower(${users.email})`, normalizeEmail(args.actor!))));
    if (!actor) throw new Error("--actor must be the email of an active user of this shop");
    const result = await closeLegacyDays(database, actor.id);
    print({ mode: "apply", ...result });
    if (result.remaining) process.exitCode = 1;
  }
} finally {
  close();
}
