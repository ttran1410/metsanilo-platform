import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { expect, it } from "vitest";
import { POST } from "@/app/api/auth/better/[...all]/route";
import { createDatabaseConnection, resetDatabaseForTests } from "@/db/client";
import { shops } from "@/db/schema";
import { resetBetterAuthForTests } from "@/lib/better-auth";
import { BROWSER_STORAGE, CHAT_COOKIE, TRY_LOOK_COOKIE } from "@/lib/browser-storage";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

it("a sign-in sets only the cookies on the list", async () => {
  const directory = mkdtempSync(join(tmpdir(), "metsanilo-browser-storage-"));
  process.env.TURSO_DATABASE_URL = `file:${join(directory, "test.db")}`;
  process.env.SHOP_ID = "shop-main";
  process.env.BETTER_AUTH_URL = "http://localhost:3000/api/auth/better";
  process.env.BETTER_AUTH_SECRET = "test-only-better-auth-secret-at-least-32-characters";
  resetEnvForTests(); resetDatabaseForTests(); resetBetterAuthForTests();
  const { database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL);
  try {
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
    await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" });
    const credentials = { email: "admin@example.test", password: "Valid!pass123" };
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", ...credentials, role: "ADMIN" });
    // As the sign-in form sends it.
    const response = await POST(new Request("http://localhost:3000/api/auth/better/sign-in/email", {
      method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ ...credentials, rememberMe: false }),
    }));
    expect(response.status).toBe(200);
    const names = response.headers.getSetCookie().map((cookie) => cookie.split("=")[0].replace(/^__Secure-/, ""));
    expect(names.toSorted()).toEqual(BROWSER_STORAGE.filter(({ kind, key, who }) => kind === "cookie" && who === "staff" && key !== TRY_LOOK_COOKIE).map(({ key }) => key).toSorted());
  } finally {
    resetDatabaseForTests(); resetBetterAuthForTests(); close();
    rmSync(directory, { recursive: true, force: true });
  }
});

const files = (readdirSync("src", { recursive: true }) as string[]).filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes(".stories.")).map((file) => ({ file: file.replaceAll("\\", "/"), code: readFileSync(join("src", file), "utf8") }));
const filesWith = (pattern: RegExp) => files.filter(({ code }) => pattern.test(code)).map(({ file }) => file);

it("only the list's own file uses browser storage, so every key is on the list", () => {
  expect(filesWith(/\b(?:localStorage|sessionStorage|indexedDB|cookieStore)\b|document\.cookie|\bcaches\.(?:open|match)|serviceWorker/)).toEqual(["lib/browser-storage.ts"]);
});

it("two places set a cookie themselves, for staff who try a look and for customers who write to staff; the sign-in cookies come from Better Auth", () => {
  expect(filesWith(/\bcookies(?:\(\))?\)?\.set\(|\bcookies\b[^;]*\bfrom\s*["']next\/headers["']/)).toEqual([]);
  // The wrapper copies the headers of Better Auth. What the route sets is in tests/storefront-try-look.test.tsx.
  expect(filesWith(/set-cookie/i).toSorted()).toEqual(["app/api/admin/storefront-theme/try/route.ts", "app/api/public/chat/visitor.ts", "lib/better-auth-wrapper.ts"]);
  expect(readFileSync("src/app/api/admin/storefront-theme/try/route.ts", "utf8").match(/set-cookie.*/gi)).toEqual([expect.stringContaining('`${TRY_LOOK_COOKIE}=')]);
  // What it sets is in tests/chat-staff-api.test.ts.
  expect(readFileSync("src/app/api/public/chat/visitor.ts", "utf8").match(/`\$\{\w+\}=\$\{key/g)).toEqual(["`${CHAT_COOKIE}=${key"]);
});

it("no page loads a script, frame, picture or style from another company", () => {
  // The admin shows the shop's own front page in a frame.
  const frames = files.flatMap(({ file, code }) => [...code.matchAll(/<iframe[^>]*/g)].map(([tag]) => `${file} ${tag}`));
  expect(frames).toEqual([expect.stringMatching(/^app\/admin\/theme\/storefront-theme\.tsx <iframe key=\{src\} src=\{src\} /)]);
  expect(readFileSync("src/app/admin/theme/storefront-theme.tsx", "utf8")).toContain("const src = `/fi?look-preview=");
  expect(filesWith(/<(?:script|embed|object)\b|next\/script|createElement\(["'](?:script|iframe)["']\)|\bsrc=\{?["'`]https?:|@import\s+(?:url\()?["']?https?:|url\(["']?https?:|sendBeacon/i)).toEqual([]);
  // Links that a person opens, the shop's own addresses and SVG names. Before a new one is added here, check that no page loads it.
  const addresses = files.flatMap(({ code }) => [...code.matchAll(/https?:\/\/([\w.-]+|\$\{\w+\})/g)].map(([, host]) => host));
  expect([...new Set(addresses)].toSorted()).toEqual(["${profile}", "${typed}", "admin", "facebook.com", "internal", "localhost", "metsanilo-test.vercel.app", "metsanilo.vercel.app", "wa.me", "www.google.com", "www.w3.org"]);
});

it("a new package is checked for what it stores and loads before it is added here", () => {
  const { dependencies } = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
  expect(Object.keys(dependencies).toSorted()).toEqual(["@better-auth/drizzle-adapter", "@libsql/client", "@vercel/blob", "better-auth", "drizzle-orm", "lucide-react", "next", "react", "react-dom", "zod"]);
});

it("one cookie is all that is stored for customers, as the Cookies page, the privacy notice and Settings say", () => {
  expect(BROWSER_STORAGE.filter(({ who }) => who !== "staff").map(({ key, kind }) => [key, kind])).toEqual([[CHAT_COOKIE, "cookie"]]);
});
