import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

const project = resolve(import.meta.dirname, "..");

/** The checkout these tests are in. */
export const checkout = resolve(project, "..");

/**
 * GitHub has already built the checkout in the job before this one, so the shop starts from there. Everywhere else
 * it is built and started in a copy of the checkout's files without the `.env` files, which Next.js would read by itself.
 */
export const builtCheckout = process.env.E2E_BUILT_CHECKOUT === "true";
export const shopDirectory = builtCheckout ? checkout : join(project, ".shop");

/** Everything one run creates. Removed at the start of the next run. */
export const runDirectory = process.env.E2E_RUN_DIRECTORY || join(project, ".run");
export const sessionFile = (role: string) => join(runDirectory, "sessions", `${role}.json`);

export const port = Number(process.env.SHOP_PORT ?? 3177);
export const baseURL = `http://localhost:${port}`;
export const timeZone = "Europe/Helsinki";

/** Both are good for one run only, and are never printed. */
export const newSecret = () => randomBytes(32).toString("hex");
export const newPassword = () => `Aa1!${randomBytes(18).toString("base64url")}`;

/**
 * The only variables the shop gets. Nothing else is passed on from the shell, so a database address or a
 * token that happens to be set there can never reach the shop.
 */
export function shopEnvironment(secrets: { admin: string; auth: string }): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NEXT_TELEMETRY_DISABLED: "1",
    TURSO_DATABASE_URL: `file:${join(runDirectory, "shop.db")}`,
    SHOP_ID: "shop-main",
    SHOP_SLUG: "metsanilo",
    // As in the live shop: only days of an open harvest in an open season are sold.
    SHARED_SEASONS_ENFORCED: "true",
    BETTER_AUTH_URL: baseURL,
    BETTER_AUTH_SECRET: secrets.auth,
    MEDIA_STORAGE: "local",
    MEDIA_LOCAL_DIR: join(runDirectory, "uploads"),
    BOOTSTRAP_ADMIN_EMAIL: "qa-admin@example.com",
    BOOTSTRAP_ADMIN_PASSWORD: secrets.admin,
    ADMIN_DISPLAY_NAME: "QA Admin",
    SHOP_NAME_FI: "Testikauppa",
    SHOP_NAME_EN: "Test shop",
    SHOP_TIMEZONE: timeZone,
    PICKUP_NAME_FI: "Nouto",
    PICKUP_NAME_EN: "Pickup",
    PICKUP_ADDRESS: "Testikatu 1",
    PICKUP_INSTRUCTIONS_FI: "Testiohje",
    PICKUP_INSTRUCTIONS_EN: "Test instructions",
    PICKUP_TIME: "18:00",
    CONTACT_PHONE: "+358401234567",
    CONTACT_EMAIL: "qa-shop@example.com",
    CONTACT_HOURS: "9-17",
    SEED_PRODUCT_CODE: "BLUEBERRY",
    SEED_PRODUCT_NAME_FI: "Mustikka",
    SEED_PRODUCT_NAME_EN: "Blueberry",
    SEED_PACKAGE_LABEL_FI: "5 litraa",
    SEED_PACKAGE_LABEL_EN: "5 litres",
    SEED_PACKAGE_ML: "5000",
    SEED_PACKAGE_PRICE_CENTS: "3500",
    SEED_AVAILABLE_FROM: shopDay(0),
    SEED_AVAILABLE_THROUGH: shopDay(30),
    SEED_DAILY_CAPACITY_ML: "200000",
  };
}

/** The date in the shop, `days` from today, as YYYY-MM-DD. */
export function shopDay(days: number) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
