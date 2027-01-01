import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const LAYER_RULE = "@typescript-eslint/no-restricted-imports";
const eslint = new ESLint();

/** What the layer rules of eslint.config.mjs say about this code, as if it stood in this file. */
async function layerErrors(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath });
  const broken = result.messages.filter((message) => message.fatal);
  expect(broken).toEqual([]);
  return result.messages.filter((message) => message.ruleId === LAYER_RULE && message.severity === 2).map((message) => message.message);
}

describe("layer rules in eslint.config.mjs", { timeout: 30_000 }, () => {
  it.each([
    ["React in the domain", "src/domain/example.ts", `import { useState } from "react";`, "Put components and hooks in src/app"],
    ["Next.js in the domain", "src/domain/chat/example.ts", `import { cookies } from "next/headers";`, "pass plain values to the domain function"],
    ["the app in the domain", "src/domain/example.ts", `import { success } from "@/app/api/response";`, "Move the shared code to src/domain"],
    ["the app in the domain, by a relative path", "src/domain/chat/example.ts", `import { success } from "../../app/api/response";`, "Move the shared code to src/domain"],
    ["the app in the domain, passed on", "src/domain/example.ts", `export { success } from "@/app/api/response";`, "Move the shared code to src/domain"],
    ["the app in lib", "src/lib/example.ts", `import { success } from "@/app/api/response";`, "src/lib must not import from src/app"],
    ["the app in db", "src/db/example.ts", `import { success } from "../app/api/response";`, "src/db must not import from src/app"],
    ["a table in a route", "src/app/api/admin/example/route.ts", `import { orders } from "@/db/schema";`, "Move the query to a function in src/domain"],
    ["a table in a page, by a relative path", "src/app/admin/example/page.tsx", `import { orders } from "../../../db/schema";`, "Move the query to a function in src/domain"],
    ["a query helper in a route", "src/app/api/public/example/route.ts", `import { eq } from "drizzle-orm";`, "Move the query to a function in src/domain"],
    ["the database driver in a route", "src/app/api/public/example/route.ts", `import { createClient } from "@libsql/client";`, "Move the query to a function in src/domain"],
  ])("refuses %s and says where the code belongs", async (_name, filePath, code, advice) => {
    expect(await layerErrors(filePath, code)).toEqual([expect.stringContaining(advice)]);
  });

  it.each([
    ["a table type in the app", "src/app/admin/example.ts", `import type { orders } from "@/db/schema";`],
    ["the database connection in the app", "src/app/api/admin/example/route.ts", `import { db } from "@/db/client";`],
    ["tables and queries in the domain", "src/domain/example.ts", `import { eq } from "drizzle-orm";\nimport { orders } from "@/db/schema";`],
    ["React and Next.js in lib", "src/lib/example.ts", `import { useRouter } from "next/navigation";\nimport { useState } from "react";`],
    ["the health check", "src/app/api/health/route.ts", `import { sql } from "drizzle-orm";`],
  ])("allows %s", async (_name, filePath, code) => {
    expect(await layerErrors(filePath, code)).toEqual([]);
  });
});
