import path from "node:path";
import glob from "fast-glob";

const adminRoutesDir = path.resolve(process.cwd(), "src/app/api/admin");
const httpMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
// reports/[report] rejects an unknown report key (404) before it authenticates, so give it a real one.
const paramValues: Record<string, string> = { report: "sales" };

export type AdminRouteAnswer = {
  /** Such as `PATCH /api/admin/products/[id]`. */
  route: string;
  /** 0 when the handler threw or the file exports no method. */
  status: number;
  code: unknown;
  correlationId: unknown;
  message: unknown;
};

/** Finds every admin route file and calls each HTTP method it exports, with a simple request. */
export async function callEveryAdminRoute(headers: Record<string, string> = {}): Promise<AdminRouteAnswer[]> {
  const answers: AdminRouteAnswer[] = [];
  for (const relativeFile of glob.sync("**/route.ts", { cwd: adminRoutesDir }).sort()) {
    const routePath = path.posix.join("/api/admin", path.posix.dirname(relativeFile));
    const params: Record<string, string> = {};
    const urlPath = routePath.replace(/\[([^\]]+)\]/g, (_, name: string) => (params[name] = paramValues[name] ?? `gate-${name}`));
    const routeModule = (await import(path.join(adminRoutesDir, relativeFile))) as Record<string, unknown>;
    const methods = httpMethods.filter((method) => typeof routeModule[method] === "function");
    const failed = { status: 0, code: null, correlationId: null };
    if (methods.length === 0) answers.push({ ...failed, route: routePath, message: "exports no HTTP method" });

    for (const method of methods) {
      const route = `${method} ${routePath}`;
      const handler = routeModule[method] as (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
      const request = new Request(`http://localhost:3000${urlPath}`, {
        method,
        headers: { origin: "http://localhost:3000", "content-type": "application/json", ...headers },
        ...(method === "GET" || method === "HEAD" ? {} : { body: "{}" }),
      });
      try {
        const response = await handler(request, { params: Promise.resolve(params) });
        const body = (await response.json().catch(() => null)) as { code?: unknown; correlationId?: unknown; message?: unknown } | null;
        answers.push({ route, status: response.status, code: body?.code ?? null, correlationId: body?.correlationId ?? null, message: body?.message ?? null });
      } catch (error) {
        answers.push({ ...failed, route, message: `threw ${error instanceof Error ? error.name : typeof error}` });
      }
    }
  }
  return answers;
}

/** How many route files answered, to see that the search still finds them. */
export function routeCount(answers: AdminRouteAnswer[]): number {
  return new Set(answers.map((answer) => answer.route.split(" ").at(-1))).size;
}

/** Shown when a method does not refuse. */
export const REFUSAL_ADVICE = "These methods do not refuse. 200 or 422: nothing stops the person, so give the method its `permission` in executeAdminRoute (src/app/api/admin/module.ts). "
  + "404 on a route with a [param]: it checks the value before the person; check the person first, or add a real value to paramValues in tests/admin-route-calls.ts.";

/** The answers that are not this refusal, one readable line each. */
export function notRefusedWith(answers: AdminRouteAnswer[], status: number, code: string): string[] {
  return answers
    .filter((answer) => answer.status !== status || answer.code !== code || typeof answer.correlationId !== "string" || !answer.correlationId)
    .map((answer) => `${answer.route}: ${answer.status} ${answer.code ?? answer.message}`);
}
