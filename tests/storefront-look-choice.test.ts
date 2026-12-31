import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Looks that are not built yet, so choosing between looks is proved before the first one is finished.
vi.mock("@/domain/storefront-look-registry", async (importOriginal) => {
  const { STOREFRONT_LOOKS } = await importOriginal<typeof import("@/domain/storefront-look-registry")>();
  return { STOREFRONT_LOOKS: { ...STOREFRONT_LOOKS, sato: { name: "Sato", themes: [{ key: "forest-harvest", name: "Forest harvest" }] }, kirkas: { name: "Kirkas", themes: [{ key: "metsa", name: "Metsä" }, { key: "havu", name: "Havu" }] }, ruutu: { name: "Ruutu", unfinished: true, themes: [{ key: "lakka", name: "Lakka" }] } } };
});

import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, shops, storefrontThemeVersions } from "@/db/schema";
import { appearanceName, storefrontAppearance, type StorefrontAppearance } from "@/domain/storefront-looks";
import { getStorefrontDraft, getStorefrontThemeState, publishStorefrontThemeDraft, rollbackStorefrontTheme, saveStorefrontThemeDraft } from "@/domain/storefront-themes";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-look-choice-"));
let database: Database;
let close: () => void;
const look = (lookKey: string, themeKey: string) => ({ lookKey, themeKey });
const publish = async (lookKey: string, themeKey: string) => {
  const draft = await saveStorefrontThemeDraft(database, look(lookKey, themeKey), "admin");
  return publishStorefrontThemeDraft(database, draft.id, look(lookKey, themeKey), "admin");
};
const onShop = async () => {
  const shop = (await database.query.shops.findFirst({ where: eq(shops.id, "shop-looks") }))!;
  return look(shop.storefrontLook, shop.storefrontTheme);
};
const refusedChoice = { code: "VALIDATION_ERROR", status: 422 };

beforeEach(async () => {
  const url = `file:${join(directory, `${crypto.randomUUID()}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-looks";
  resetEnvForTests();
  ({ database, close } = createDatabaseConnection(url));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-looks", "shop-other"].map((id) => ({ id, slug: id, nameFi: "Metsänilo", nameEn: "Metsanilo", timezone: "Europe/Helsinki", storefrontTheme: "arctic-mist", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Torikatu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions", pickupTime: "20:00" })));
});
afterEach(() => close());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("choosing a look", () => {
  it("changes nothing for customers until it is published, and then look and theme together", async () => {
    const draft = await saveStorefrontThemeDraft(database, look("kirkas", "havu"), "admin");
    expect(await onShop()).toEqual(look("classic", "arctic-mist"));
    expect(await getStorefrontDraft(database)).toEqual(look("kirkas", "havu"));

    await publishStorefrontThemeDraft(database, draft.id, look("kirkas", "havu"), "admin");
    expect(await onShop()).toEqual(look("kirkas", "havu"));
    expect(await getStorefrontDraft(database)).toBeNull();
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "theme.published"));
    expect(JSON.parse(entry.detailsJson!)).toMatchObject({ before: look("classic", "arctic-mist"), after: look("kirkas", "havu") });
    const other = await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") });
    expect(look(other!.storefrontLook, other!.storefrontTheme)).toEqual(look("classic", "arctic-mist"));
  });

  it("lets staff try a look that is not finished, but never puts it on the shop", async () => {
    const draft = await saveStorefrontThemeDraft(database, look("ruutu", "lakka"), "admin");
    await expect(publishStorefrontThemeDraft(database, draft.id, look("ruutu", "lakka"), "admin")).rejects.toMatchObject(refusedChoice);
    expect(await onShop()).toEqual(look("classic", "arctic-mist"));
    expect(await getStorefrontDraft(database)).toEqual(look("ruutu", "lakka"));
  });

  it.each([["a theme of another look", "kirkas", "forest-harvest"], ["a look that is not there", "avara", "havu"], ["no look", "", "havu"]])("refuses %s", async (_name, lookKey, themeKey) => {
    await expect(saveStorefrontThemeDraft(database, look(lookKey, themeKey), "admin")).rejects.toMatchObject(refusedChoice);
    await expect(publishStorefrontThemeDraft(database, "any", look(lookKey, themeKey), "admin")).rejects.toMatchObject(refusedChoice);
    expect(await database.select().from(storefrontThemeVersions)).toEqual([]);
  });

  it("changes the theme of the shop before the redesign only while that shop is live", async () => {
    await publish("classic", "nordic-ink");
    await publish("sato", "forest-harvest");
    await expect(saveStorefrontThemeDraft(database, look("classic", "berry-season"), "admin")).rejects.toMatchObject(refusedChoice);
    expect(await onShop()).toEqual(look("sato", "forest-harvest"));
  });

  it("does not publish when a colleague chose another look with a theme of the same name (#809)", async () => {
    const draft = await saveStorefrontThemeDraft(database, look("classic", "forest-harvest"), "first");
    await saveStorefrontThemeDraft(database, look("sato", "forest-harvest"), "second");
    await expect(publishStorefrontThemeDraft(database, draft.id, look("classic", "forest-harvest"), "first")).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    expect(await onShop()).toEqual(look("classic", "arctic-mist"));
  });

  it("gives a stored theme of another look the first one of its own", () => {
    expect(storefrontAppearance({ storefrontLook: "kirkas", storefrontTheme: "forest-harvest" })).toEqual(look("kirkas", "metsa"));
    expect(appearanceName(look("kirkas", "metsa") as StorefrontAppearance)).toBe("Kirkas, Metsä");
    expect(appearanceName(look("classic", "nordic-ink") as StorefrontAppearance)).toBe("Nordic ink");
  });
});

describe("going back", () => {
  it("restores look and theme after the very first publish", async () => {
    await publish("kirkas", "metsa");
    const { beforeRedesign } = await getStorefrontThemeState(database);
    expect(beforeRedesign).toMatchObject({ ...look("classic", "arctic-mist"), version: 0, status: "SUPERSEDED" });
    await rollbackStorefrontTheme(database, beforeRedesign!.id, "admin");
    expect(await onShop()).toEqual(look("classic", "arctic-mist"));
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "theme.rolled_back"));
    expect(JSON.parse(entry.detailsJson!)).toMatchObject({ before: look("kirkas", "metsa"), after: look("classic", "arctic-mist") });
  });

  it("still finds the shop before the redesign, with its last theme, after more than 12 versions", async () => {
    await publish("classic", "nordic-ink");
    for (let count = 0; count < 13; count += 1) await publish("kirkas", count % 2 ? "havu" : "metsa");
    const { versions, beforeRedesign } = await getStorefrontThemeState(database);
    expect(versions).toHaveLength(12);
    expect(versions.some(({ lookKey }) => lookKey === "classic")).toBe(false);
    await rollbackStorefrontTheme(database, beforeRedesign!.id, "admin");
    expect(await onShop()).toEqual(look("classic", "nordic-ink"));
  });

  it("has nothing to go back to before the first publish", async () => {
    expect(await getStorefrontThemeState(database)).toMatchObject({ publishedLook: "classic", publishedTheme: "arctic-mist", versions: [], beforeRedesign: null });
  });
});
