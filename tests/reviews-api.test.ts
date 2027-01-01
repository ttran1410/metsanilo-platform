import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import { GET, POST } from "@/app/api/public/reviews/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, products, reviews, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-reviews-api-"));
let database: Database;
let close: () => void;

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-reviews";
  resetEnvForTests();
  resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(url));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-reviews", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", reviewsVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(customers).values({ id: "known", shopId: "shop-reviews", name: "Known Person", mobile: "+358401111111", createdAt: "2027-06-01T09:00:00.000Z", updatedAt: "2027-06-01T09:00:00.000Z" });
});
afterAll(() => {
  close();
  rmSync(directory, { recursive: true, force: true });
});

const complete = { displayName: "Aino E.", isAnonymous: false, rating: 4, reviewText: "Hyviä ja puhtaita marjoja.", publicationAcknowledgement: true, locale: "fi" };
const send = async (body: object) => {
  const response = await POST(new Request("http://localhost/api/public/reviews", { method: "POST", body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const saved = (id: string) => database.query.reviews.findFirst({ where: eq(reviews.id, id) });

it("saves a review for staff to read", async () => {
  const { status, body } = await send(complete);
  expect(status).toBe(201);
  expect(await saved(body.data.id)).toMatchObject({ displayName: "Aino E.", rating: 4, originalText: "Hyviä ja puhtaita marjoja.", status: "PENDING", contact: null });
});

it("saves a review without a name, and asks for none", async () => {
  const { status, body } = await send({ ...complete, displayName: undefined, isAnonymous: true });
  expect(status).toBe(201);
  expect(await saved(body.data.id)).toMatchObject({ isAnonymous: true, reviewerName: null });
});

it("ignores the old question about the customer register, and never makes a customer (#1143)", async () => {
  const { status, body } = await send({ ...complete, contact: "040 999 8877", crmConsent: true });
  expect(status).toBe(201);
  expect(await saved(body.data.id)).toMatchObject({ contact: "+358409998877", customerId: null, verifiedBuyer: false });
  expect(await database.select({ id: customers.id }).from(customers)).toEqual([{ id: "known" }]);
});

it("never tells if the phone number belongs to a customer (#1143)", async () => {
  const [known, unknown] = [await send({ ...complete, contact: "0401111111" }), await send({ ...complete, contact: "0402222222" })];
  expect((await saved(known.body.data.id))!.customerId).toBe("known");
  for (const { body } of [known, unknown]) expect(body.data).toEqual({ id: expect.any(String), status: "PENDING" });
});

it("refuses a berry that this shop does not have, and saves nothing (#751)", async () => {
  await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  const berry = { code: "BERRY", nameFi: "Marja", nameEn: "Berry", availableFrom: "2027-01-01", availableThrough: "2027-12-31" };
  await database.insert(products).values([{ ...berry, id: "ours", slug: "ours", shopId: "shop-reviews" }, { ...berry, id: "theirs", slug: "theirs", shopId: "shop-other" }]);
  const everything = async () => [await database.select().from(reviews), await database.select().from(customers)];
  const before = await everything();
  for (const productId of ["unknown", "theirs"]) {
    const { status, body } = await send({ ...complete, contact: "040 777 6655", crmConsent: true, productId });
    expect({ status, code: body.code }, productId).toEqual({ status: 404, code: "NOT_FOUND" });
  }
  expect(await everything()).toEqual(before);
  const { status, body } = await send({ ...complete, productId: "ours" });
  expect(status).toBe(201);
  expect(await saved(body.data.id)).toMatchObject({ productId: "ours" });
});

it("refuses a body that is not JSON (#751)", async () => {
  const response = await POST(new Request("http://localhost/api/public/reviews", { method: "POST", body: "{not json" }));
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
});

it.each([
  ["the permission to publish", { publicationAcknowledgement: undefined }], ["a rating", { rating: undefined }], ["a rating from 1 to 5", { rating: 6 }],
  ["ten characters", { reviewText: "Hyvä" }], ["ten characters that are not spaces", { reviewText: "Hyvä            " }], ["a name", { displayName: " " }],
])("refuses a review without %s", async (_name, change) => {
  const { status, body } = await send({ ...complete, ...change });
  expect(status).toBe(422);
  expect(body).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
});

it("takes and shows no reviews while they are hidden", async () => {
  await database.update(shops).set({ reviewsVisible: false });
  expect((await send(complete)).status).toBe(404);
  const response = await GET(new Request("http://localhost/api/public/reviews?locale=fi"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ data: { reviews: [], rollup: { ratingAvg: 0, reviewCount: 0 } }, correlationId: expect.any(String) });
});
