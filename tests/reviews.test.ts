import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, sql } from "drizzle-orm";
import { auditEntries, customerIdentityKeys, customers, orderCustomerIdentityReviews, orders, packages, products, reviews, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import {
  confirmManualReview,
  createManualReview,
  createPublicReview,
  deleteReview,
  getReviewRollup,
  linkReviewToCustomerOrOrder,
  listFeaturedReviews,
  listPublishedReviews,
  moderateReview,
  bulkModerateReviews,
  replyToReview,
  updateFullReview,
  updateReviewPublicationIdentity,
} from "@/domain/reviews";
import { moderateAdminReview } from "@/domain/admin-review-actions";
import { GET as getAdminReviewsRoute, PATCH as patchAdminReview, PUT as putAdminReview } from "@/app/api/admin/reviews/route";
import { GET as getReviewsVisibilityRoute, PUT as putReviewsVisibilityRoute } from "@/app/api/admin/reviews/visibility/route";
import { readReviewsVisibility } from "@/app/admin/reviews/reviews-workspace";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-review-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;

describe("Review Engine & Social Proof Trust System", () => {
  it("rejects review actions with a mismatched admin shop context", async () => {
    await expect(moderateAdminReview(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-other" }, shop: { id: "shop-main" } }, { id: "review-1", status: "APPROVED", expectedUpdatedAt: "2026-08-01T10:00:00.000Z" }))
      .rejects.toThrow("Admin action context shop mismatch");
  });
  beforeEach(async () => {
    databaseUrl = `file:${join(directory, `test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
    process.env.TURSO_DATABASE_URL = databaseUrl;
    process.env.SHOP_ID = "shop-main";
    resetEnvForTests();
    const connection = createDatabaseConnection(databaseUrl);
    database = connection.database;
    closeDatabase = connection.close;
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

    await database.insert(shops).values({
      id: "shop-main",
      slug: "main",
      nameFi: "Testikauppa",
      nameEn: "Test Shop",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Nouto",
      pickupNameEn: "Pickup",
      pickupAddress: "Torikatu 1",
      pickupInstructionsFi: "Ohje",
      pickupInstructionsEn: "Instruction",
      pickupTime: "20:00",
      reviewsVisible: true,
    });
  });

  afterEach(() => {
    if (closeDatabase) closeDatabase();
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });


  it("auto-matches public review with digital order for verified buyer status", async () => {
    // Seed product, package & order
    await database.insert(products).values({
      id: "prod-1",
      shopId: "shop-main",
      code: "MUSTIKKA",
      slug: "mustikka",
      nameFi: "Mustikka",
      nameEn: "Blueberry",
      availableFrom: "2026-06-01",
      availableThrough: "2026-09-30",
    });

    await database.insert(packages).values({
      id: "pkg-1",
      shopId: "shop-main",
      productId: "prod-1",
      labelFi: "10L",
      labelEn: "10L",
      volumeMl: 10000,
      priceCents: 5000,
    });

    await database.insert(orders).values({
      id: "ord-1001",
      shopId: "shop-main",
      publicReference: "R-9102",
      idempotencyKey: "idemp-1",
      productId: "prod-1",
      packageId: "pkg-1",
      productNameFi: "Mustikka",
      productNameEn: "Blueberry",
      packageLabelFi: "10L",
      packageLabelEn: "10L",
      quantity: 1,
      volumeMl: 10000,
      itemSubtotalCents: 5000,
      fulfillmentDate: "2026-08-20",
      fulfillmentMethod: "PICKUP",
      customerName: "Maija Virtanen",
      mobile: "0401234567",
      locale: "fi",
      status: "PICKED_UP",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });


    const result = await createPublicReview(database, {
      displayName: "Maija V.",
      rating: 5,
      originalText: "Aivan mahtavia mustikoita! Suoraan pakkaseen.",
      publicationAcknowledgement: true,
      contact: "R-9102",
      locale: "fi",
    });

    expect(result.verifiedBuyer).toBe(true);
    expect(result.verificationType).toBe("DIGITAL_ORDER");

    const created = await database.query.reviews.findFirst({
      where: (tbl, { eq }) => eq(tbl.id, result.id),
    });
    expect(created?.orderId).toBe("ord-1001");
  });

  it("calculates rating rollups accurately on review moderation", async () => {
    const r1 = await createPublicReview(database, {
      displayName: "Antti K.",
      rating: 5,
      originalText: "Loistava laatu ja nopea toimitus!",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    const r2 = await createPublicReview(database, {
      displayName: "Pekka M.",
      rating: 4,
      originalText: "Hyvät marjat mutta noudossa oli pientä ruuhkaa.",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    await moderateReview(database, {
      id: r1.id,
      status: "APPROVED",
      actor: "admin@test.fi",
    });

    await moderateReview(database, {
      id: r2.id,
      status: "APPROVED",
      actor: "admin@test.fi",
    });

    const rollup = await getReviewRollup(database);
    expect(rollup.ratingAvg).toBe(4.5);
    expect(rollup.reviewCount).toBe(2);
    expect(rollup.starDistribution["5"]).toBe(1);
    expect(rollup.starDistribution["4"]).toBe(1);
  });

  it("keeps the public rollup empty until a review is approved and clears it after hiding", async () => {
    expect(await getReviewRollup(database)).toMatchObject({ ratingAvg: 0, reviewCount: 0 });

    const review = await createPublicReview(database, {
      displayName: "Review Tester",
      rating: 3,
      originalText: "The berries were fresh and the pickup was easy.",
      publicationAcknowledgement: true,
      locale: "en",
    });
    expect(await getReviewRollup(database)).toMatchObject({ ratingAvg: 0, reviewCount: 0 });

    await moderateReview(database, { id: review.id, status: "APPROVED", actor: "admin@test.fi" });
    expect(await getReviewRollup(database)).toMatchObject({ ratingAvg: 3, reviewCount: 1 });

    await moderateReview(database, { id: review.id, status: "HIDDEN", actor: "admin@test.fi" });
    expect(await getReviewRollup(database)).toMatchObject({ ratingAvg: 0, reviewCount: 0 });
  });

  it("supports seller replies and logs audit trails", async () => {
    const rev = await createPublicReview(database, {
      displayName: "Liisa S.",
      rating: 5,
      originalText: "Puhtaita ja suuria marjoja!",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    await moderateReview(database, {
      id: rev.id,
      status: "APPROVED",
      actor: "admin@test.fi",
    });

    const updated = await replyToReview(database, {
      id: rev.id,
      replyText: "Lämmin kiitos palautteesta Liisa!",
      actor: "admin@test.fi",
    });

    expect(updated.sellerReplyText).toBe("Lämmin kiitos palautteesta Liisa!");
    expect(updated.sellerRepliedBy).toBe("admin@test.fi");
  });

  it("moderates review batches atomically and returns refreshed items", async () => {
    const first = await createPublicReview(database, {
      displayName: "Batch One",
      rating: 5,
      originalText: "Erinomainen satokausi ja hyvä palvelu.",
      publicationAcknowledgement: true,
      locale: "fi",
    });
    const second = await createPublicReview(database, {
      displayName: "Batch Two",
      rating: 4,
      originalText: "Hyvä tuote ja nopea nouto.",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    const result = await bulkModerateReviews(database, {
      reviews: [first, second, first].map(({ id }) => ({ id })),
      status: "APPROVED",
      actor: "admin@test.fi",
    });

    expect(result.count).toBe(2);
    expect(result.items.every((review) => review.status === "APPROVED")).toBe(true);
  });

  it("supports offline manual review import with consent tracking", async () => {
    const imported = await createManualReview(database, {
      displayName: "Matti V.",
      isAnonymous: true,
      rating: 5,
      originalText: "Kiitos marjoista WhatsAppin kautta!",
      acknowledgementSource: "WHATSAPP",
      publicationConsentNote: "Reviewer requested anonymous publication in WhatsApp.",
      actor: "staff@test.fi",
    });

    expect(imported.isAnonymous).toBe(true);
    expect(imported.reviewerName).toBe("Matti V.");
    expect(imported.publicationAcknowledgement).toBe(true);
    expect(imported.acknowledgementSource).toBe("WHATSAPP");
    expect(imported.publicNameConsentNote).toBe("Reviewer requested anonymous publication in WhatsApp.");
    expect(imported.verifiedBuyer).toBe(false);
    expect(imported.verificationType).toBe("UNVERIFIED");
  });

  it("supports FACEBOOK and custom channel sources for manual review import and consent confirmation", async () => {
    const fbImported = await createManualReview(database, {
      displayName: "Facebook User",
      rating: 5,
      originalText: "Ihanaa marjasatoa, tilattiin Facebookin kautta!",
      acknowledgementSource: "FACEBOOK",
      actor: "staff@test.fi",
    });
    expect(fbImported.publicationAcknowledgement).toBe(true);
    expect(fbImported.acknowledgementSource).toBe("FACEBOOK");

    const unconfirmed = await createManualReview(database, {
      displayName: "Unconfirmed User",
      rating: 5,
      originalText: "Upea tuote ja ystävällinen palvelu!",
      actor: "staff@test.fi",
    });
    expect(unconfirmed.publicationAcknowledgement).toBe(false);

    const confirmed = await confirmManualReview(database, {
      id: unconfirmed.id,
      source: "FACEBOOK",
      note: "Confirmed via Facebook Messenger chat",
      actor: "staff@test.fi",
    });
    expect(confirmed.publicationAcknowledgement).toBe(true);
    expect(confirmed.acknowledgementSource).toBe("FACEBOOK");
  });

  it("allows featuring an approved review without providing status parameter", async () => {
    const rev = await createPublicReview(database, {
      displayName: "Sari H.",
      rating: 5,
      originalText: "Erinomaisia marjoja, tilaan uudelleen!",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    await moderateReview(database, {
      id: rev.id,
      status: "APPROVED",
      actor: "admin@test.fi",
    });

    const featured = await moderateReview(database, {
      id: rev.id,
      featured: true,
      actor: "admin@test.fi",
    });

    expect(featured.featured).toBe(true);
    expect(featured.status).toBe("APPROVED");
  });

  it("keeps the rejection reason when only the text of a rejected review changes", async () => {
    const { id } = await createPublicReview(database, { displayName: "Sari H.", rating: 1, originalText: "Osta halvat kengät täältä!", publicationAcknowledgement: true, locale: "fi" });
    await moderateReview(database, { id, status: "REJECTED", rejectionReason: "SPAM", actor: "admin@test.fi" });

    expect(await moderateReview(database, { id, displayText: "Osta kengät", actor: "admin@test.fi" })).toMatchObject({ status: "REJECTED", rejectionReason: "SPAM", displayText: "Osta kengät" });
    expect((await database.select().from(auditEntries)).map(({ detailsJson }) => JSON.parse(detailsJson!).rejectionReason)).toEqual(["SPAM", "SPAM"]);
    expect(await moderateReview(database, { id, status: "REJECTED", rejectionReason: "PROFANITY", actor: "admin@test.fi" })).toMatchObject({ rejectionReason: "PROFANITY" });
    expect(await moderateReview(database, { id, status: "APPROVED", actor: "admin@test.fi" })).toMatchObject({ rejectionReason: null });
  });

  it("supports listFeaturedReviews random sampling and limit behavior", async () => {
    for (let i = 1; i <= 5; i++) {
      const rev = await createPublicReview(database, {
        displayName: `User ${i}`,
        rating: 5,
        originalText: `Review text ${i} for testing featured limit.`,
        publicationAcknowledgement: true,
        locale: "fi",
      });
      await moderateReview(database, {
        id: rev.id,
        status: "APPROVED",
        featured: i <= 4,
        actor: "admin@test.fi",
      });
    }

    const featured = await listFeaturedReviews(database, 3);
    expect(featured.length).toBe(3);
    const names = featured.map((f) => f.displayName);
    expect(new Set(names).size).toBe(3);
  });

  it("supports pagination in listPublishedReviews", async () => {
    for (let i = 1; i <= 15; i++) {
      const rev = await createPublicReview(database, {
        displayName: `Customer ${i}`,
        rating: 5,
        originalText: `Test review number ${i} for published reviews pagination.`,
        publicationAcknowledgement: true,
        locale: "fi",
      });
      await moderateReview(database, {
        id: rev.id,
        status: "APPROVED",
        actor: "admin@test.fi",
      });
    }

    const page1Result = await listPublishedReviews(database, { page: 1, limit: 10 });
    if (Array.isArray(page1Result)) throw new Error("Expected paginated review result");
    const page1 = page1Result;
    expect(page1.items.length).toBe(10);
    expect(page1.total).toBe(15);
    expect(page1.totalPages).toBe(2);

    const page2Result = await listPublishedReviews(database, { page: 2, limit: 10 });
    if (Array.isArray(page2Result)) throw new Error("Expected paginated review result");
    const page2 = page2Result;
    expect(page2.items.length).toBe(5);
  });

  async function seedIdentityFixtures() {
    const timestamp = new Date().toISOString();
    await database.insert(products).values({ id: "prod-i", shopId: "shop-main", code: "HILLA", slug: "hilla", nameFi: "Hilla", nameEn: "Cloudberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31", active: true });
    await database.insert(packages).values({ id: "pkg-i", shopId: "shop-main", productId: "prod-i", labelFi: "2L", labelEn: "2L", volumeMl: 2000, priceCents: 4000 });
    await database.insert(customers).values([
      { id: "cust-buyer", shopId: "shop-main", name: "Buyer", mobile: "+358403333333", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-profile-only", shopId: "shop-main", name: "Maija Profiili", email: "profile@test.fi", facebookProfile: "https://www.facebook.com/profile.php?id=100012345", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-weak-fb", shopId: "shop-main", name: "Weak Facebook", facebookProfile: "facebook.com/maija.marja", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-dup-1", shopId: "shop-main", name: "Duplicate One", mobile: "+358404444444", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-dup-2", shopId: "shop-main", name: "Duplicate Two", mobile: "+358404444444", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-gone", shopId: "shop-main", name: "Anonymized customer", mobile: "ANONYMIZED-cust-gon", createdAt: timestamp, updatedAt: timestamp },
    ]);
    const order = (id: string, customerId: string | null, contact: { mobile?: string; email?: string; facebookProfile?: string }) => ({
      id, shopId: "shop-main", publicReference: `R-${id}`, idempotencyKey: `idem-${id}`, customerId, productId: "prod-i", packageId: "pkg-i",
      productNameFi: "Hilla", productNameEn: "Cloudberry", packageLabelFi: "2L", packageLabelEn: "2L", quantity: 1, volumeMl: 2000,
      itemSubtotalCents: 4000, fulfillmentDate: "2026-08-23", fulfillmentMethod: "PICKUP" as const, customerName: "Snapshot", mobile: contact.mobile ?? "+358409999999",
      email: contact.email ?? null, facebookProfile: contact.facebookProfile ?? null, locale: "fi" as const, status: "PICKED_UP" as const, createdAt: timestamp, updatedAt: timestamp,
    });
    await database.insert(orders).values([
      // Two orders by the same buyer: a contact match must not pick either one.
      order("ord-buyer-1", "cust-buyer", { mobile: "+358403333333" }),
      order("ord-buyer-2", "cust-buyer", { mobile: "+358403333333" }),
      order("ord-unique", "cust-buyer", { email: "Unique.Order@Test.fi" }),
      // The anonymized customer's order snapshot keeps the old contact (ADR-0019).
      order("ord-gone", "cust-gone", { mobile: "+358405555555" }),
      // A live order sharing that phone is the only order the phone may match.
      order("ord-live", null, { mobile: "+358405555555" }),
      order("ord-fb", null, { facebookProfile: "https://www.facebook.com/profile.php?id=100099" }),
      order("ord-fb-other", null, { facebookProfile: "facebook.com/profile.php?id=100098" }),
    ]);
  }

  const submitPublic = (contact: string, extra: { crmConsent?: boolean; displayName?: string } = {}) => createPublicReview(database, {
    displayName: extra.displayName ?? "Reviewer",
    rating: 5,
    originalText: "Hyvää marjaa ja ystävällistä palvelua.",
    publicationAcknowledgement: true,
    contact,
    crmConsent: extra.crmConsent,
    locale: "fi",
  });
  const storedReview = (id: string) => database.query.reviews.findFirst({ where: eq(reviews.id, id) });
  const customerCount = async () => (await database.select().from(customers)).length;

  it("creates a CRM profile for a new public reviewer through the shared identity rules without verifying a purchase", async () => {
    const first = await submitPublic("+358409998877", { crmConsent: true, displayName: "Matti Meikäläinen" });
    const created = await database.query.customers.findFirst({ where: eq(customers.mobile, "+358409998877") });
    expect(created).toMatchObject({ name: "Matti Meikäläinen", marketingConsentStatus: "NOT_CONSENTED" });
    expect(first).toMatchObject({ verifiedBuyer: false, verificationType: "UNVERIFIED" });
    expect(await storedReview(first.id)).toMatchObject({ customerId: created!.id, orderId: null, verifiedBuyer: false });
    expect(await database.select().from(customerIdentityKeys).where(eq(customerIdentityKeys.customerId, created!.id))).toHaveLength(1);

    // The same phone in another format reuses the profile, and the profile alone still proves no purchase.
    const second = await submitPublic("040 999 8877", { crmConsent: true });
    expect(await storedReview(second.id)).toMatchObject({ customerId: created!.id, verifiedBuyer: false, verificationType: "UNVERIFIED" });
    expect(await database.select().from(customers).where(eq(customers.mobile, "+358409998877"))).toHaveLength(1);
  });

  it("matches public reviewers only by strong identifiers and resolves orders only when unambiguous", async () => {
    await seedIdentityFixtures();
    const before = await customerCount();

    // Names and weak Facebook values never match or create a profile.
    for (const contact of ["Maija Profiili", "facebook.com/maija.marja", "@maija.marja"]) {
      const review = await submitPublic(contact, { crmConsent: true });
      expect(await storedReview(review.id)).toMatchObject({ customerId: null, orderId: null, verifiedBuyer: false });
    }
    // Conflicting profiles stay unlinked for staff instead of picking one or creating another.
    const conflict = await submitPublic("0404444444", { crmConsent: true });
    expect(await storedReview(conflict.id)).toMatchObject({ customerId: null, orderId: null, verifiedBuyer: false });
    expect(await customerCount()).toBe(before);

    // A numeric Facebook ID or email identifies the profile; without an order it is not a verified buyer.
    for (const contact of ["facebook.com/profile.php?id=100012345", "PROFILE@test.fi"]) {
      const review = await submitPublic(contact);
      expect(await storedReview(review.id)).toMatchObject({ customerId: "cust-profile-only", verifiedBuyer: false, verificationType: "UNVERIFIED" });
    }

    // Several orders for one phone: no order is chosen, but the buyer's profile and history verify the review.
    const several = await submitPublic("0403333333");
    expect(await storedReview(several.id)).toMatchObject({ orderId: null, customerId: "cust-buyer", verifiedBuyer: true, verificationType: "HISTORICAL_MATCH" });
    // A contact matching exactly one order, or an exact reference, links that order.
    const unique = await submitPublic("unique.order@test.fi");
    expect(await storedReview(unique.id)).toMatchObject({ orderId: "ord-unique", customerId: "cust-buyer", fulfillmentDate: "2026-08-23", verificationType: "DIGITAL_ORDER" });
    const facebook = await submitPublic("https://m.facebook.com/profile.php?id=100099");
    expect(await storedReview(facebook.id)).toMatchObject({ orderId: "ord-fb", verificationType: "DIGITAL_ORDER" });
    const reference = await submitPublic("#R-ord-buyer-2");
    expect(await storedReview(reference.id)).toMatchObject({ orderId: "ord-buyer-2", customerId: "cust-buyer", verificationType: "DIGITAL_ORDER" });
  });

  it("never reconnects a new public review to an anonymized profile through its old order data", async () => {
    await seedIdentityFixtures();

    const byReference = await submitPublic("R-ord-gone", { crmConsent: true });
    expect(await storedReview(byReference.id)).toMatchObject({ customerId: null, orderId: null, verifiedBuyer: false });

    // The old snapshot phone never counts as a match: the live order is the unique match, not an ambiguous one.
    const byPhone = await submitPublic("+358405555555", { crmConsent: true });
    expect(await storedReview(byPhone.id)).toMatchObject({ customerId: null, orderId: "ord-live", verificationType: "DIGITAL_ORDER" });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "cust-gone") })).toMatchObject({ mobile: "ANONYMIZED-cust-gon", email: null });
  });

  it("creates one CRM profile for concurrent public reviews from the same new reviewer", async () => {
    const results = await Promise.all([
      submitPublic("same.person@test.fi", { crmConsent: true }),
      submitPublic(" Same.Person@test.fi ", { crmConsent: true }),
      submitPublic("same.person@test.fi", { crmConsent: true }),
    ]);
    const profiles = await database.select().from(customers).where(eq(customers.email, "same.person@test.fi"));
    expect(profiles).toHaveLength(1);
    for (const result of results) expect(await storedReview(result.id)).toMatchObject({ customerId: profiles[0].id, verifiedBuyer: false });
  });

  it("requires staff to choose among several contact-matched orders and applies identity rules to manual reviews", async () => {
    await seedIdentityFixtures();
    const manual = (orderId: string) => createManualReview(database, {
      displayName: "Imported", rating: 5, originalText: "Tuotu arvostelu puhelimesta.", orderId, acknowledgementSource: "PHONE", actor: "staff@test.fi",
    });
    const reviewCount = async () => (await database.select().from(reviews)).length;

    await expect(manual("0403333333")).rejects.toMatchObject({ code: "REVIEW_ORDER_AMBIGUOUS", status: 409 });
    await expect(manual("0404444444")).rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_AMBIGUOUS" });
    for (const term of ["Maija Profiili", "facebook.com/maija.marja", "R-ord-gone"]) {
      await expect(manual(term)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await reviewCount()).toBe(0);

    expect(await manual("R-ord-buyer-1")).toMatchObject({ orderId: "ord-buyer-1", customerId: "cust-buyer", verificationType: "DIGITAL_ORDER" });
    expect(await manual("UNIQUE.ORDER@test.fi")).toMatchObject({ orderId: "ord-unique", verificationType: "DIGITAL_ORDER" });
    expect(await manual("+358405555555")).toMatchObject({ orderId: "ord-live", customerId: null });
    expect(await manual("profile@test.fi")).toMatchObject({ orderId: null, customerId: "cust-profile-only", verifiedBuyer: false, verificationType: "UNVERIFIED" });
    const audit = await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "review.manual_created"), orderBy: (entries, { desc }) => desc(entries.createdAt) });
    expect(audit?.detailsJson).not.toContain("profile@test.fi");

    await database.insert(reviews).values({ id: "rev-ambiguous", shopId: "shop-main", displayName: "E.", rating: 4, originalText: "Hyvää marjaa", status: "PENDING", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await expect(updateFullReview(database, { id: "rev-ambiguous", orderId: "+358403333333", actor: "admin@test.fi" }))
      .rejects.toMatchObject({ code: "REVIEW_ORDER_AMBIGUOUS" });
    expect(await storedReview("rev-ambiguous")).toMatchObject({ orderId: null, customerId: null });
  });

  it("keeps anonymous publication separate from verification and CRM consent", async () => {
    const rev = await createPublicReview(database, {
      isAnonymous: true,
      displayName: "Private Reviewer",
      rating: 5,
      originalText: "Anonyymi palaute, jonka tekstin pitää näkyä julkisesti.",
      contact: "+358409998876",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    expect(rev.isAnonymous).toBe(true);
    expect(rev.verifiedBuyer).toBe(false);
    expect(await database.query.customers.findFirst({ where: eq(customers.mobile, "+358409998876") })).toBeUndefined();

    await moderateReview(database, { id: rev.id, status: "APPROVED", actor: "admin@test.fi" });
    const published = await listPublishedReviews(database, { locale: "fi" });
    expect(Array.isArray(published)).toBe(true);
    if (Array.isArray(published)) {
      expect(published[0]?.displayName).toBe("Anonyymi asiakas");
      expect(published[0]).not.toHaveProperty("contact");
    }
  });

  it("requires consent evidence and re-moderation when restoring a public name", async () => {
    const rev = await createPublicReview(database, {
      isAnonymous: true,
      rating: 5,
      originalText: "Anonyymi palaute, jonka tekstin pitää näkyä julkisesti.",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    await expect(updateReviewPublicationIdentity(database, {
      id: rev.id,
      isAnonymous: false,
      reviewerName: "Matti Meikäläinen",
      consentSource: "",
      consentNote: "",
      actor: "admin@test.fi",
    })).rejects.toThrow();

    await moderateReview(database, { id: rev.id, status: "APPROVED", actor: "admin@test.fi" });
    const updated = await updateReviewPublicationIdentity(database, {
      id: rev.id,
      isAnonymous: false,
      reviewerName: "Matti Meikäläinen",
      consentSource: "EMAIL",
      consentNote: "Reviewer explicitly requested public attribution.",
      actor: "admin@test.fi",
    });
    expect(updated.status).toBe("PENDING_CONFIRMATION");
    expect(updated.displayName).toBe("Matti Meikäläinen");
  });

  it("anonymizes an approved named review immediately and records a dedicated audit action", async () => {
    const rev = await createPublicReview(database, {
      displayName: "Named Reviewer",
      rating: 5,
      originalText: "Named review that will be switched to anonymous publication.",
      publicationAcknowledgement: true,
      locale: "en",
    });
    await moderateReview(database, { id: rev.id, status: "APPROVED", actor: "admin@test.fi" });

    const updated = await updateReviewPublicationIdentity(database, {
      id: rev.id,
      isAnonymous: true,
      reviewerName: "Named Reviewer",
      consentSource: "PHONE",
      consentNote: "Reviewer requested anonymous publication by phone.",
      actor: "admin@test.fi",
    });

    expect(updated.isAnonymous).toBe(true);
    expect(updated.status).toBe("APPROVED");
    const audit = await database.query.auditEntries.findFirst({
      where: (entries, { and, eq }) => and(
        eq(entries.entityId, rev.id),
        eq(entries.action, "review.publication_identity_changed"),
      ),
    });
    expect(audit?.action).toBe("review.publication_identity_changed");
  });

  it("refuses to verify a buyer through linking without an order or customer", async () => {
    const rev = await createPublicReview(database, {
      displayName: "Liisa K.",
      rating: 5,
      originalText: "Ihania marjoja!",
      contact: "liisa@example.fi",
      publicationAcknowledgement: true,
      locale: "fi",
    });

    await expect(linkReviewToCustomerOrOrder(database, {
      reviewId: rev.id,
      verifiedBuyer: true,
      actor: "admin@test.fi",
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { verifiedBuyer: "EVIDENCE_REQUIRED" } });
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, rev.id) })).toMatchObject({ verifiedBuyer: false, verificationType: "UNVERIFIED" });
  });

  it("rejects unresolved or ineligible review links and never enriches anonymized customers", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(shops).values({
      id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true,
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Muu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
    });
    await database.insert(customers).values([
      { id: "cust-other-shop", shopId: "shop-other", name: "Other shop", email: "other@test.fi", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-anonymized", shopId: "shop-main", name: "Anonymized customer", mobile: "ANONYMIZED-cust-ano", createdAt: timestamp, updatedAt: timestamp },
    ]);
    await database.insert(reviews).values({
      id: "rev-link", shopId: "shop-main", customerId: "cust-anonymized", displayName: "Former customer", rating: 5,
      originalText: "Hyvää", contact: "former@test.fi", status: "PENDING", createdAt: timestamp, updatedAt: timestamp,
    });

    for (const target of [{ customerId: "cust-other-shop" }, { customerId: "cust-anonymized" }, { orderId: "#UNKNOWN-REF" }]) {
      await expect(linkReviewToCustomerOrOrder(database, { reviewId: "rev-link", ...target, verifiedBuyer: true, actor: "admin@test.fi" }))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-link") })).toMatchObject({ customerId: "cust-anonymized", orderId: null, verifiedBuyer: false });

    await linkReviewToCustomerOrOrder(database, { reviewId: "rev-link", verifiedBuyer: true, actor: "admin@test.fi" });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "cust-anonymized") })).toMatchObject({ email: null });
  });

  it("links reviews only to consistent customer and order pairs without changing CRM profiles", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(products).values({ id: "prod-l", shopId: "shop-main", code: "PUOLUKKA", slug: "puolukka", nameFi: "Puolukka", nameEn: "Lingonberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31", active: true });
    await database.insert(packages).values({ id: "pkg-l", shopId: "shop-main", productId: "prod-l", labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 2500 });
    await database.insert(customers).values([
      { id: "cust-a", shopId: "shop-main", name: "Customer A", mobile: "+358401111111", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-b", shopId: "shop-main", name: "Customer B", mobile: "+358402222222", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-gone", shopId: "shop-main", name: "Anonymized customer", mobile: "ANONYMIZED-cust-gon", createdAt: timestamp, updatedAt: timestamp },
    ]);
    const order = (id: string, customerId: string) => ({
      id, shopId: "shop-main", publicReference: `R-${id}`, idempotencyKey: `idem-${id}`, customerId, productId: "prod-l", packageId: "pkg-l",
      productNameFi: "Puolukka", productNameEn: "Lingonberry", packageLabelFi: "5L", packageLabelEn: "5L", quantity: 1, volumeMl: 5000,
      itemSubtotalCents: 2500, fulfillmentDate: "2026-08-20", fulfillmentMethod: "PICKUP" as const, customerName: "Snapshot", mobile: "0401111111",
      locale: "fi" as const, status: "PICKED_UP" as const, createdAt: timestamp, updatedAt: timestamp,
    });
    await database.insert(orders).values([order("ord-b", "cust-b"), order("ord-gone", "cust-gone")]);
    await database.insert(reviews).values({
      id: "rev-pair", shopId: "shop-main", customerId: "cust-a", displayName: "A.", rating: 5,
      originalText: "Hyvää", contact: "a.reviewer@test.fi", status: "PENDING", createdAt: timestamp, updatedAt: timestamp,
    });
    const link = (target: { orderId?: string; customerId?: string }) =>
      linkReviewToCustomerOrOrder(database, { reviewId: "rev-pair", ...target, verifiedBuyer: true, actor: "admin@test.fi" });

    await expect(link({ orderId: "R-ord-gone" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(link({ orderId: "ord-b", customerId: "cust-a" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-pair") })).toMatchObject({ customerId: "cust-a", orderId: null, verifiedBuyer: false });

    expect(await link({ orderId: "#R-ord-b" })).toMatchObject({ customerId: "cust-b", orderId: "ord-b", verificationType: "DIGITAL_ORDER" });
    await expect(link({ customerId: "cust-a" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "cust-b") })).toMatchObject({ email: null, version: 1 });
  });

  it("applies the same association rules when editing a review and blocks orders awaiting identity resolution", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(products).values({ id: "prod-e", shopId: "shop-main", code: "KARPALO", slug: "karpalo", nameFi: "Karpalo", nameEn: "Cranberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31", active: true });
    await database.insert(packages).values({ id: "pkg-e", shopId: "shop-main", productId: "prod-e", labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 2500 });
    await database.insert(customers).values([
      { id: "cust-a", shopId: "shop-main", name: "Customer A", mobile: "+358401111111", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-b", shopId: "shop-main", name: "Customer B", mobile: "+358402222222", createdAt: timestamp, updatedAt: timestamp },
      { id: "cust-gone", shopId: "shop-main", name: "Anonymized customer", mobile: "ANONYMIZED-cust-gon", createdAt: timestamp, updatedAt: timestamp },
    ]);
    const order = (id: string, customerId: string | null) => ({
      id, shopId: "shop-main", publicReference: `R-${id}`, idempotencyKey: `idem-${id}`, customerId, productId: "prod-e", packageId: "pkg-e",
      productNameFi: "Karpalo", productNameEn: "Cranberry", packageLabelFi: "5L", packageLabelEn: "5L", quantity: 1, volumeMl: 5000,
      itemSubtotalCents: 2500, fulfillmentDate: "2026-08-21", fulfillmentMethod: "PICKUP" as const, customerName: "Snapshot", mobile: "+358401111111",
      locale: "fi" as const, status: "PICKED_UP" as const, createdAt: timestamp, updatedAt: timestamp,
    });
    await database.insert(orders).values([order("ord-b", "cust-b"), order("ord-gone", "cust-gone"), order("ord-gone-2", "cust-gone"), order("ord-pending", null)]);
    await database.insert(orderCustomerIdentityReviews).values({
      id: "pending-1", shopId: "shop-main", orderId: "ord-pending", reason: "CONFLICTING_IDENTIFIERS", candidateIdsJson: "[\"cust-a\",\"cust-b\"]", status: "PENDING", createdAt: timestamp,
    });
    await database.insert(reviews).values([
      { id: "rev-edit", shopId: "shop-main", customerId: "cust-a", displayName: "A.", rating: 5, originalText: "Hyvää marjaa", status: "APPROVED", createdAt: timestamp, updatedAt: timestamp },
      { id: "rev-gone", shopId: "shop-main", customerId: "cust-gone", displayName: "G.", rating: 5, originalText: "Hyvää marjaa", status: "PENDING", createdAt: timestamp, updatedAt: timestamp },
    ]);
    const edit = (orderId: string) => updateFullReview(database, { id: "rev-edit", orderId, actor: "admin@test.fi" });
    const auditCount = async () => (await database.select().from(auditEntries)).length;

    await expect(edit("R-UNKNOWN")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(edit("R-ord-gone")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(edit("R-ord-pending")).rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_PENDING" });
    await expect(linkReviewToCustomerOrOrder(database, { reviewId: "rev-edit", orderId: "ord-pending", actor: "admin@test.fi" }))
      .rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_PENDING" });
    await expect(linkReviewToCustomerOrOrder(database, { reviewId: "rev-gone", orderId: "ord-gone-2", actor: "admin@test.fi" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await auditCount()).toBe(0);
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-edit") })).toMatchObject({ customerId: "cust-a", orderId: null });

    expect(await edit("#R-ord-b")).toMatchObject({ customerId: "cust-b", orderId: "ord-b", fulfillmentDate: "2026-08-21" });
    expect(await edit("")).toMatchObject({ customerId: "cust-b", orderId: null });
    expect(await auditCount()).toBe(2);
  });

  it("returns an error without committing publication identity when the edit route rejects the order", async () => {
    resetDatabaseForTests();
    const timestamp = new Date().toISOString();
    await database.insert(reviews).values({ id: "rev-route", shopId: "shop-main", displayName: "Anon", reviewerName: "Liisa K.", isAnonymous: true, rating: 5, originalText: "Hyvää marjaa", status: "APPROVED", featured: true, createdAt: timestamp, updatedAt: timestamp });
    const before = await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-route") });
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });

    const response = await putAdminReview(new Request("http://localhost/api/admin/reviews", {
      method: "PUT",
      headers: { cookie: session.headers.get("cookie")!, "content-type": "application/json" },
      body: JSON.stringify({ id: "rev-route", action: "publication_identity", isAnonymous: false, reviewerName: "Liisa K.", consentSource: "PHONE", consentNote: "Agreed by phone", orderId: "R-MISSING", expectedUpdatedAt: timestamp }),
    }));

    expect(response.status).toBe(404);
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-route") })).toEqual(before);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
    resetDatabaseForTests();
  });

  it("returns a visibility shape the reviews workspace reads after load and update", async () => {
    resetDatabaseForTests();
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });
    const request = (method: "GET" | "PUT", body?: unknown) => new Request("http://localhost/api/admin/reviews/visibility", {
      method,
      headers: { cookie: session.headers.get("cookie")!, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    expect(readReviewsVisibility(await (await getReviewsVisibilityRoute(request("GET"))).json())).toBe(true);
    const hidden = await (await putReviewsVisibilityRoute(request("PUT", { visible: false }))).json();
    expect(readReviewsVisibility(hidden)).toBe(false);
    // #914: the answer names the person by ID, never by email.
    expect(hidden.data).toEqual({ visible: false, updatedBy: "admin" });
    expect(readReviewsVisibility(await (await getReviewsVisibilityRoute(request("GET"))).json())).toBe(false);
    // #743: who changed it, and from what to what.
    const entries = await database.select().from(auditEntries);
    expect(entries).toMatchObject([{ actor: "admin", action: "shop.settings_updated", entityId: "shop-main" }]);
    expect(JSON.parse(entries[0].detailsJson!)).toMatchObject({ before: { reviewsVisible: true }, after: { reviewsVisible: false } });

    await database.run(sql`create trigger refuse_audit before insert on audit_entries begin select raise(abort, 'refused'); end`);
    expect((await putReviewsVisibilityRoute(request("PUT", { visible: true }))).status).toBe(500);
    expect(readReviewsVisibility(await (await getReviewsVisibilityRoute(request("GET"))).json())).toBe(false);
    resetDatabaseForTests();
  });

  it("keeps the submitted original text immutable while edits change the display text", async () => {
    resetDatabaseForTests();
    const timestamp = new Date().toISOString();
    await database.insert(reviews).values({ id: "rev-text", shopId: "shop-main", displayName: "Aino", rating: 5, originalText: "Alkuperäinen palaute marjoista", status: "APPROVED", createdAt: timestamp, updatedAt: timestamp });
    const before = await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-text") });
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });
    const put = (body: Record<string, unknown>) => putAdminReview(new Request("http://localhost/api/admin/reviews", {
      method: "PUT",
      headers: { cookie: session.headers.get("cookie")!, "content-type": "application/json" },
      body: JSON.stringify({ id: "rev-text", expectedUpdatedAt: timestamp, ...body }),
    }));

    const rejected = await put({ originalText: "Rewritten feedback text", displayText: "Edited copy" });
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).fieldErrors).toHaveProperty("originalText");
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-text") })).toEqual(before);
    expect(await database.select().from(auditEntries)).toHaveLength(0);

    const edited = await put({ displayText: "Edited copy" });
    expect(edited.status).toBe(200);
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-text") }))
      .toMatchObject({ originalText: "Alkuperäinen palaute marjoista", displayText: "Edited copy" });
    resetDatabaseForTests();
  });

  it("authorizes each review command by its own permission before any change", async () => {
    resetDatabaseForTests();
    const timestamp = new Date().toISOString();
    await database.insert(reviews).values({ id: "rev-perm", shopId: "shop-main", displayName: "Aino", isAnonymous: true, rating: 5, originalText: "Hyvää marjaa", status: "APPROVED", publicationAcknowledgement: true, createdAt: timestamp, updatedAt: timestamp });
    // STAFF has reviews.write but neither reviews.moderate (#603) nor reviews.feature by default.
    const account = async (id: string, overrides: Record<string, boolean>) => {
      const session = await provisionAuthenticatedTestUser(database, { id, shopId: "shop-main", role: "STAFF", email: `${id}@example.test`, password: "Disposable-test-password-349!" });
      const grants = Object.entries(overrides).map(([permission, granted]) => ({ id: `${id}-${permission}`, shopId: "shop-main", userId: id, permission, granted, updatedAt: timestamp }));
      if (grants.length) await database.insert(userPermissions).values(grants);
      return async (body: Record<string, unknown>) => patchAdminReview(new Request("http://localhost/api/admin/reviews", {
        method: "PATCH",
        headers: { cookie: session.headers.get("cookie")!, "content-type": "application/json" },
        body: JSON.stringify({ id: "rev-perm", expectedUpdatedAt: (await current())!.updatedAt, ...body }),
      }));
    };
    const moderator = await account("moderator", { "reviews.moderate": true });
    const featureOnly = await account("feature-only", { "reviews.moderate": false, "reviews.feature": true });
    const writeOnly = await account("write-only", { "reviews.moderate": false });
    const current = () => database.query.reviews.findFirst({ where: eq(reviews.id, "rev-perm") });
    const before = await current();

    expect((await moderator({ featured: true })).status).toBe(403);
    expect((await featureOnly({ featured: true, status: "HIDDEN" })).status).toBe(403);
    expect((await writeOnly({ action: "publication_identity", isAnonymous: false, reviewerName: "Aino K.", consentSource: "PHONE", consentNote: "Agreed by phone" })).status).toBe(403);
    expect(await current()).toEqual(before);
    expect(await database.select().from(auditEntries)).toHaveLength(0);

    expect((await featureOnly({ featured: true })).status).toBe(200);
    expect(await current()).toMatchObject({ featured: true, status: "APPROVED" });
    expect((await moderator({ sellerReplyText: "Kiitos!" })).status).toBe(200);
    resetDatabaseForTests();
  });

  it("rolls back each single-review mutation when its audit or rating rollup write fails", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(reviews).values({ id: "rev-atomic", shopId: "shop-main", displayName: "Aino", rating: 4, originalText: "Hyvää marjaa", status: "PENDING", publicationAcknowledgement: true, createdAt: timestamp, updatedAt: timestamp });
    const snapshot = async () => ({
      reviews: await database.select().from(reviews),
      audits: await database.select().from(auditEntries),
      shop: await database.query.shops.findFirst({ where: eq(shops.id, "shop-main") }),
    });
    const failWrite = (trigger: string, when: string) => database.run(sql.raw(`CREATE TRIGGER ${trigger} ${when} BEGIN SELECT RAISE(ABORT, 'write unavailable'); END`));
    const before = await snapshot();

    const auditFailures: Array<[string, () => Promise<unknown>]> = [
      ["review.approved", () => moderateReview(database, { id: "rev-atomic", status: "APPROVED", actor: "admin@test.fi" })],
      ["review.seller_replied", () => replyToReview(database, { id: "rev-atomic", replyText: "Kiitos!", actor: "admin@test.fi" })],
      ["review.publication_confirmed", () => confirmManualReview(database, { id: "rev-atomic", source: "PHONE", actor: "admin@test.fi" })],
      ["review.deleted", () => deleteReview(database, { id: "rev-atomic", actor: "admin@test.fi" })],
      ["review.manual_created", () => createManualReview(database, { displayName: "Liisa", rating: 5, originalText: "Erinomaisia mustikoita", actor: "admin@test.fi" })],
    ];
    for (const [action, mutate] of auditFailures) {
      await failWrite("reject_review_audit", `BEFORE INSERT ON audit_entries WHEN NEW.action = '${action}'`);
      await expect(mutate()).rejects.toThrow();
      await database.run(sql`DROP TRIGGER reject_review_audit`);
      expect(await snapshot(), action).toEqual(before);
    }

    await failWrite("reject_rollup", "BEFORE UPDATE ON shops");
    await expect(moderateReview(database, { id: "rev-atomic", status: "APPROVED", actor: "admin@test.fi" })).rejects.toThrow();
    await expect(deleteReview(database, { id: "rev-atomic", actor: "admin@test.fi" })).rejects.toThrow();
    await database.run(sql`DROP TRIGGER reject_rollup`);
    expect(await snapshot()).toEqual(before);
  });

  it("searches and filters the whole shop before paginating the admin review list", async () => {
    resetDatabaseForTests();
    const timestamp = new Date().toISOString();
    await database.insert(products).values({ id: "prod-s", shopId: "shop-main", code: "MUSTIKKA", slug: "mustikka", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31", active: true });
    await database.insert(packages).values({ id: "pkg-s", shopId: "shop-main", productId: "prod-s", labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 2500 });
    await database.insert(orders).values({
      id: "ord-s", shopId: "shop-main", publicReference: "H-Z9Q8X", idempotencyKey: "idem-s", productId: "prod-s", packageId: "pkg-s",
      productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5L", packageLabelEn: "5L", quantity: 1, volumeMl: 5000,
      itemSubtotalCents: 2500, fulfillmentDate: "2026-08-22", fulfillmentMethod: "PICKUP" as const, customerName: "Snapshot", mobile: "+358405555555",
      locale: "fi" as const, status: "PICKED_UP" as const, createdAt: timestamp, updatedAt: timestamp,
    });
    const review = (id: string, minute: number, fields: Partial<typeof reviews.$inferInsert>) => ({
      id, shopId: "shop-main", displayName: "Anonymous customer", rating: 5, originalText: "Hyvää marjaa", status: "APPROVED" as const,
      createdAt: `2026-08-01T10:${String(minute).padStart(2, "0")}:00.000Z`, updatedAt: timestamp, ...fields,
    });
    await database.insert(reviews).values([
      review("rev-s1", 5, { contact: "+358 40 777 1111" }),
      review("rev-s2", 4, { reviewerName: "Kaisa Virtanen", status: "PENDING_CONFIRMATION" }),
      review("rev-s3", 3, { orderId: "ord-s", status: "PENDING" }),
      review("rev-s4", 2, { contact: "kaisa@example.fi", status: "PENDING" }),
      review("rev-s5", 1, { originalText: "Ei osumaa hakuun", featured: true }),
      review("rev-s6", 0, { originalText: "Hylätty arvio", status: "REJECTED" }),
    ]);
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });
    const list = async (query: string) => {
      const response = await getAdminReviewsRoute(new Request(`http://localhost/api/admin/reviews?${query}`, { headers: { cookie: session.headers.get("cookie")! } }));
      const { data } = await response.json() as { data: { items: Array<{ id: string }>; total: number } };
      return { ids: data.items.map((item) => item.id), total: data.total };
    };

    expect(await list("q=kaisa&page=1&pageSize=1")).toEqual({ ids: ["rev-s2"], total: 2 });
    expect(await list("q=kaisa&page=2&pageSize=1")).toEqual({ ids: ["rev-s4"], total: 2 });
    expect(await list("q=777&pageSize=10")).toEqual({ ids: ["rev-s1"], total: 1 });
    expect(await list("q=H-Z9Q8X&pageSize=10")).toEqual({ ids: ["rev-s3"], total: 1 });
    expect(await list("status=PENDING,PENDING_CONFIRMATION&pageSize=10")).toEqual({ ids: ["rev-s2", "rev-s3", "rev-s4"], total: 3 });
    expect(await list("status=PENDING,PENDING_CONFIRMATION&q=kaisa&pageSize=10")).toEqual({ ids: ["rev-s2", "rev-s4"], total: 2 });

    // Tab counters describe the whole shop on every page, tab, and search.
    for (const query of ["page=1&pageSize=1", "page=3&pageSize=2", "q=kaisa&pageSize=10", "status=REJECTED&pageSize=10"]) {
      const response = await getAdminReviewsRoute(new Request(`http://localhost/api/admin/reviews?${query}`, { headers: { cookie: session.headers.get("cookie")! } }));
      expect((await response.json()).data.summary, query).toEqual({ pending: 3, approved: 2, featured: 1, rejected: 1, all: 6 });
    }
    resetDatabaseForTests();
  });

  it("refuses every review mutation for another shop's review and leaves it unchanged", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Toinen", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 2", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    await database.insert(reviews).values({ id: "rev-other", shopId: "shop-other", displayName: "Other", rating: 3, originalText: "Toisen kaupan arvio", status: "PENDING", publicationAcknowledgement: true, createdAt: timestamp, updatedAt: timestamp });
    const before = await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-other") });
    const actor = "admin@test.fi";

    const mutations: Array<() => Promise<unknown>> = [
      () => moderateReview(database, { id: "rev-other", status: "APPROVED", featured: true, actor }),
      () => bulkModerateReviews(database, { reviews: [{ id: "rev-other" }], status: "HIDDEN", actor }),
      () => replyToReview(database, { id: "rev-other", replyText: "Kiitos", actor }),
      () => confirmManualReview(database, { id: "rev-other", source: "PHONE", actor }),
      () => updateFullReview(database, { id: "rev-other", displayText: "Muokattu", actor }),
      () => updateReviewPublicationIdentity(database, { id: "rev-other", isAnonymous: true, consentSource: "PHONE", consentNote: "Asked by phone", actor }),
      () => linkReviewToCustomerOrOrder(database, { reviewId: "rev-other", verifiedBuyer: false, actor }),
      () => deleteReview(database, { id: "rev-other", actor }),
    ];
    for (const mutate of mutations) await expect(mutate()).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "rev-other") })).toEqual(before);
    expect(await database.select().from(auditEntries)).toEqual([]);
  });

  it("requires a linked order or customer for verified buyers in every command and resets the type when unverified", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(customers).values({ id: "cust-e", shopId: "shop-main", name: "Customer E", email: "e@test.fi", createdAt: timestamp, updatedAt: timestamp });
    const base = { shopId: "shop-main", displayName: "E.", rating: 5, originalText: "Hyvää marjaa", status: "APPROVED" as const, publicationAcknowledgement: true, createdAt: timestamp, updatedAt: timestamp };
    await database.insert(reviews).values([
      { ...base, id: "rev-none" },
      { ...base, id: "rev-cust", customerId: "cust-e" },
      { ...base, id: "rev-order-verified", customerId: "cust-e", verifiedBuyer: true, verificationType: "DIGITAL_ORDER" as const },
      { ...base, id: "rev-legacy", verifiedBuyer: true, verificationType: "STAFF_MANUAL" as const },
    ]);
    const actor = "admin@test.fi";
    const state = async (id: string) => {
      const row = (await database.query.reviews.findFirst({ where: eq(reviews.id, id) }))!;
      return [row.verifiedBuyer, row.verificationType];
    };
    const evidenceRequired = { code: "VALIDATION_ERROR", fieldErrors: { verifiedBuyer: "EVIDENCE_REQUIRED" } };

    await expect(createManualReview(database, { displayName: "No proof", rating: 5, originalText: "Ei todistetta ostosta", verifiedBuyer: true, actor })).rejects.toMatchObject(evidenceRequired);
    await expect(updateFullReview(database, { id: "rev-none", verifiedBuyer: true, actor })).rejects.toMatchObject(evidenceRequired);
    await expect(moderateReview(database, { id: "rev-none", verifiedBuyer: true, actor })).rejects.toMatchObject(evidenceRequired);
    expect(await state("rev-none")).toEqual([false, "UNVERIFIED"]);
    expect(await database.select().from(auditEntries)).toEqual([]);

    await moderateReview(database, { id: "rev-cust", verifiedBuyer: true, actor });
    expect(await state("rev-cust")).toEqual([true, "STAFF_MANUAL"]);
    await moderateReview(database, { id: "rev-order-verified", verifiedBuyer: false, actor });
    expect(await state("rev-order-verified")).toEqual([false, "UNVERIFIED"]);

    // A review verified without any link before this rule keeps its state through unrelated changes.
    await updateFullReview(database, { id: "rev-legacy", displayText: "Muokattu", actor });
    await moderateReview(database, { id: "rev-legacy", status: "HIDDEN", actor });
    expect(await state("rev-legacy")).toEqual([true, "STAFF_MANUAL"]);
  });

  it("keeps verification consistent with the order and blocks association changes on pending orders", async () => {
    const timestamp = new Date().toISOString();
    await database.insert(products).values({ id: "prod-v", shopId: "shop-main", code: "VADELMA", slug: "vadelma", nameFi: "Vadelma", nameEn: "Raspberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31", active: true });
    await database.insert(packages).values({ id: "pkg-v", shopId: "shop-main", productId: "prod-v", labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 2500 });
    await database.insert(customers).values({ id: "cust-v", shopId: "shop-main", name: "Customer V", mobile: "+358403333333", createdAt: timestamp, updatedAt: timestamp });
    const order = (id: string, customerId: string | null) => ({
      id, shopId: "shop-main", publicReference: `R-${id}`, idempotencyKey: `idem-${id}`, customerId, productId: "prod-v", packageId: "pkg-v",
      productNameFi: "Vadelma", productNameEn: "Raspberry", packageLabelFi: "5L", packageLabelEn: "5L", quantity: 1, volumeMl: 5000,
      itemSubtotalCents: 2500, fulfillmentDate: "2026-08-22", fulfillmentMethod: "PICKUP" as const, customerName: "Snapshot", mobile: "+358403333333",
      locale: "fi" as const, status: "PICKED_UP" as const, createdAt: timestamp, updatedAt: timestamp,
    });
    await database.insert(orders).values([order("ord-v", "cust-v"), order("ord-held", null)]);
    await database.insert(orderCustomerIdentityReviews).values({ id: "pending-v", shopId: "shop-main", orderId: "ord-held", reason: "CONFLICTING_IDENTIFIERS", candidateIdsJson: "[\"cust-v\"]", status: "PENDING", createdAt: timestamp });
    await database.insert(reviews).values([
      { id: "rev-v", shopId: "shop-main", customerId: "cust-v", displayName: "V.", rating: 5, originalText: "Hyvää marjaa", status: "APPROVED", verifiedBuyer: true, verificationType: "HISTORICAL_MATCH", createdAt: timestamp, updatedAt: timestamp },
      { id: "rev-held", shopId: "shop-main", orderId: "ord-held", displayName: "H.", rating: 4, originalText: "Hyvää marjaa", status: "APPROVED", createdAt: timestamp, updatedAt: timestamp },
    ]);
    const edit = (input: { orderId?: string; verifiedBuyer?: boolean; displayText?: string }) => updateFullReview(database, { id: "rev-v", actor: "admin@test.fi", ...input });
    const verification = (review: { verifiedBuyer: boolean; verificationType: string; orderId: string | null; fulfillmentDate: string | null }) =>
      [review.verifiedBuyer, review.verificationType, review.orderId, review.fulfillmentDate];

    expect(verification(await edit({ displayText: "Text only" }))).toEqual([true, "HISTORICAL_MATCH", null, null]);
    // The edit dialog resubmits an empty order reference and the current verification.
    expect(verification(await edit({ displayText: "Dialog save", orderId: "", verifiedBuyer: true }))).toEqual([true, "HISTORICAL_MATCH", null, null]);
    expect(verification(await edit({ orderId: "R-ord-v", verifiedBuyer: true }))).toEqual([true, "DIGITAL_ORDER", "ord-v", "2026-08-22"]);
    expect(verification(await edit({ orderId: "", verifiedBuyer: false }))).toEqual([false, "UNVERIFIED", null, null]);
    expect(verification(await edit({ orderId: "R-ord-v", verifiedBuyer: true }))).toEqual([true, "DIGITAL_ORDER", "ord-v", "2026-08-22"]);
    expect(verification(await edit({ orderId: "" }))).toEqual([true, "STAFF_MANUAL", null, null]);

    await expect(linkReviewToCustomerOrOrder(database, { reviewId: "rev-held", customerId: "cust-v", actor: "admin@test.fi" }))
      .rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_PENDING" });
    expect(await updateFullReview(database, { id: "rev-held", displayText: "Unrelated edit", actor: "admin@test.fi" }))
      .toMatchObject({ orderId: "ord-held", customerId: null, displayText: "Unrelated edit" });
  });

  it("fetches review history and sentiment metrics inside getCustomerProfile", async () => {
    await database
      .insert(customers)
      .values({
        id: "cust-rev-1",
        shopId: "shop-main",
        name: "Sentiment Tester",
        email: "sentiment@test.fi",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .returning();

    await database.insert(reviews).values({
      id: "rev-c1",
      shopId: "shop-main",
      customerId: "cust-rev-1",
      displayName: "Sentiment Tester",
      rating: 5,
      originalText: "Fantastic quality!",
      status: "APPROVED",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await database.insert(reviews).values({
      id: "rev-c2",
      shopId: "shop-main",
      customerId: "cust-rev-1",
      displayName: "Sentiment Tester",
      rating: 4,
      originalText: "Great service",
      status: "APPROVED",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const { getCustomerProfile } = await import("@/domain/customers");
    const profile = await getCustomerProfile(database, "cust-rev-1");

    expect(profile).not.toBeNull();
    expect(profile?.reviews).toHaveLength(2);
    expect(profile?.metrics.reviewCount).toBe(2);
    expect(profile?.metrics.averageRating).toBe(4.5);

    // The review list needs reviews.read; the rating summary stays, as in the customer list (#604 C1).
    const { getAdminCustomerProfile } = await import("@/domain/admin-customer-actions");
    const context = { actor: { id: "staff", role: "STAFF" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
    const withoutReviews = await getAdminCustomerProfile(database, context, "cust-rev-1", { canReadReviews: false, canManageRetention: false });
    expect(JSON.parse(JSON.stringify(withoutReviews))).not.toHaveProperty("reviews");
    expect(withoutReviews?.metrics).toMatchObject({ reviewCount: 2, averageRating: 4.5 });
    expect((await getAdminCustomerProfile(database, context, "cust-rev-1", { canReadReviews: true, canManageRetention: false }))?.reviews).toHaveLength(2);
  });

  it("supports full review editing via updateFullReview and deletion via deleteReview", async () => {
    const created = await createManualReview(database, {
      displayName: "Matti Meikäläinen",
      rating: 4,
      originalText: "Hienot marjat mutta toimitus myöhästyi vartin.",
      actor: "admin@test.fi",
    });

    // 1. Full Edit
    const updated = await updateFullReview(database, {
      id: created.id,
      displayName: "Matti M.",
      rating: 5,
      displayText: "Hienot marjat!",
      actor: "admin@test.fi",
    });

    expect(updated.displayName).toBe("Matti M.");
    expect(updated.rating).toBe(5);
    expect(updated.displayText).toBe("Hienot marjat!");

    // 2. Delete Review
    const deleteRes = await deleteReview(database, {
      id: created.id,
      actor: "admin@test.fi",
    });

    expect(deleteRes.deleted).toBe(true);

    const check = await database.query.reviews.findFirst({
      where: eq(reviews.id, created.id),
    });
    expect(check).toBeUndefined();
  });
});
