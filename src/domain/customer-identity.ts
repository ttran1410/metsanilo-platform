import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customerIdentityKeys, customers } from "@/db/schema";
import { normalizeEmail, normalizeMobile } from "./order-input";
import { readPhone } from "./phone-number";
import { DomainError } from "./errors";

export type CustomerProfileFields = Pick<
  typeof customers.$inferSelect,
  "streetAddress" | "postalCode" | "city" | "preferredFulfillmentMethod" | "preferredLanguage"
>;

export type CustomerProfileSaveIntent = "SAVE" | "ORDER_ONLY";
export type CustomerConsentChangeIntent = "UNCHANGED" | "GRANT" | "REVOKE";

type CustomerIdentityDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
type IdentityType = typeof customerIdentityKeys.$inferSelect.identifierType;

type NormalizedIdentity = {
  mobile: string | null;
  email: string | null;
  facebookProfile: string | null;
};

export type CustomerIdentityLookup =
  | { kind: "NEW"; normalized: NormalizedIdentity }
  | { kind: "MATCH"; customer: typeof customers.$inferSelect; normalized: NormalizedIdentity }
  | { kind: "CONFLICT"; candidateIds: string[]; normalized: NormalizedIdentity };

export type CustomerIdentityResult =
  | { kind: "NEW"; customer: typeof customers.$inferSelect }
  | { kind: "MATCH"; customer: typeof customers.$inferSelect }
  | { kind: "CONFLICT"; candidateIds: string[] };

export type CustomerIdentityInput = {
  shopId: string;
  name: string;
  mobile?: string | null;
  email?: string | null;
  facebookProfile?: string | null;
  customerId?: string | null;
  expectedVersion?: number;
  /** Somebody decided already who it is (#1176): `customerId`, or a new customer without one. */
  settled?: boolean;
  preserveExistingProfile?: boolean;
  profileSaveIntent?: CustomerProfileSaveIntent;
  profile?: Partial<CustomerProfileFields>;
  consentChangeIntent?: CustomerConsentChangeIntent;
  consentSource?: "ORDER_FORM" | "ADMIN" | "MANUAL";
  /** Where a new customer came from, for its audit entry, when it is not where consent was given. */
  source?: "WEB_CHAT";
  actor?: string;
  notes?: string | null;
  createOnly?: boolean;
};

function normalizedIdentity(input: Pick<CustomerIdentityInput, "mobile" | "email" | "facebookProfile">): NormalizedIdentity {
  // Whoever takes the number in has read it with the shop's country, so here it has its code already.
  const mobile = normalizeMobile(input.mobile, "FI");
  const email = normalizeEmail(input.email);
  const facebookProfile = input.facebookProfile?.trim() || null;
  if (!mobile && !email && !facebookProfile) {
    throw new DomainError("VALIDATION_ERROR", "At least one contact method is required", 422);
  }
  return { mobile, email, facebookProfile };
}

/** A stored mobile in canonical form; null when it is absent, blank, or not a phone number. */
export function canonicalMobile(mobile: string | null) {
  return (mobile && readPhone(mobile).saved) || null;
}

/** The account named in a facebook.com address: its numeric ID or its username. Null for another page or no address. */
function facebookAccount(profile: string) {
  try {
    const url = new URL(profile.includes("://") ? profile : `https://${profile}`);
    if (!["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname)) return null;
    const account = url.pathname === "/profile.php" ? url.searchParams.get("id") : url.pathname.replace(/^\/|\/$/g, "");
    return account && !account.includes("/") ? account : null;
  } catch {
    return null;
  }
}

/** The numeric account ID in a facebook.com profile URL; every other Facebook value is weak. */
export function stableFacebookId(profile: string | null) {
  const account = profile && facebookAccount(profile);
  return account && /^\d+$/.test(account) ? account : null;
}

/**
 * One form for the ways to write the same Facebook profile, to suggest duplicates to staff.
 * A username can move to another person, so only `stableFacebookId` may link an order by itself.
 */
export function comparableFacebookProfile(profile: string | null) {
  const text = profile?.trim();
  if (!text) return null;
  const account = facebookAccount(text) ?? text.replace(/^@/, "");
  const isAddressWithoutAccount = /^(https?:\/\/)?((www|m)\.)?facebook\.com\/?$/i.test(text);
  return isAddressWithoutAccount ? null : account.toLowerCase();
}

function identityValues(normalized: NormalizedIdentity) {
  const facebookKey = stableFacebookId(normalized.facebookProfile);
  return [
    ...(normalized.mobile ? [{ identifierType: "MOBILE" as const, value: normalized.mobile }] : []),
    ...(normalized.email ? [{ identifierType: "EMAIL" as const, value: normalized.email }] : []),
    ...(facebookKey ? [{ identifierType: "FACEBOOK" as const, value: facebookKey }] : []),
  ];
}

function identifierHash(identifierType: IdentityType, value: string) {
  return createHash("sha256").update(`${identifierType}\0${value.toLowerCase()}`).digest("hex");
}

/** How the claims of a phone number, an email and a numeric Facebook ID are kept: also the ones a customer took over when two were joined. */
export const claimHashes = ({ mobile, email, facebookId }: { mobile: string | null; email: string | null; facebookId: string | null }) =>
  ([["MOBILE", mobile], ["EMAIL", email], ["FACEBOOK", facebookId]] as const).flatMap(([type, value]) => value ? [identifierHash(type, value)] : []);

/** The hash a customer's claim on a saved mobile number has, for tables that know a person only by number. */
export const mobileClaimHash = (mobile: string) => identifierHash("MOBILE", mobile);

function identityConditions(normalized: NormalizedIdentity) {
  return [
    ...(normalized.mobile ? [eq(customers.mobile, normalized.mobile)] : []),
    ...(normalized.email ? [sql`lower(trim(${customers.email})) = ${normalized.email}`] : []),
  ];
}

function keyConditions(normalized: NormalizedIdentity) {
  return identityValues(normalized).map(({ identifierType, value }) =>
    and(
      eq(customerIdentityKeys.identifierType, identifierType),
      eq(customerIdentityKeys.identifierHash, identifierHash(identifierType, value)),
    ),
  );
}

export async function lookupCustomerIdentity(
  database: CustomerIdentityDatabase,
  input: Pick<CustomerIdentityInput, "shopId" | "mobile" | "email" | "facebookProfile">,
): Promise<CustomerIdentityLookup> {
  const normalized = normalizedIdentity(input);
  const directConditions = identityConditions(normalized);
  const keys = keyConditions(normalized);
  const facebookId = stableFacebookId(normalized.facebookProfile);
  const [directMatches, claims, facebookProfiles] = await Promise.all([
    directConditions.length ? database.select({ id: customers.id }).from(customers)
      .where(and(eq(customers.shopId, input.shopId), or(...directConditions))) : [],
    keys.length ? database.select({ customerId: customerIdentityKeys.customerId, identifierType: customerIdentityKeys.identifierType }).from(customerIdentityKeys)
      .where(and(eq(customerIdentityKeys.shopId, input.shopId), or(...keys))) : [],
    normalized.facebookProfile ? database.select({ id: customers.id, profile: customers.facebookProfile }).from(customers)
      .where(and(eq(customers.shopId, input.shopId), isNotNull(customers.facebookProfile))) : [],
  ]);
  const strongMatches = [...new Set([
    ...directMatches.map((row) => row.id),
    ...claims.map((row) => row.customerId),
    ...facebookProfiles.filter((row) => facebookId && stableFacebookId(row.profile) === facebookId).map((row) => row.id),
  ])];
  const suggestions = facebookId || normalized.mobile || normalized.email ? [] : [
    ...facebookProfiles.filter((row) => row.profile?.trim().toLowerCase() === normalized.facebookProfile?.toLowerCase()).map((row) => row.id),
  ];
  const candidateIds = [...new Set([...strongMatches, ...suggestions])].sort();

  if (candidateIds.length === 0) return { kind: "NEW", normalized };
  if (candidateIds.length > 1 || strongMatches.length === 0) return { kind: "CONFLICT", candidateIds, normalized };

  const [customer] = await database
    .select()
    .from(customers)
    .where(and(eq(customers.shopId, input.shopId), eq(customers.id, candidateIds[0])))
    .limit(1);
  if (!isCustomerLinkEligible(customer)) return { kind: "NEW", normalized };
  const savedFacebookId = stableFacebookId(customer.facebookProfile);
  if ((normalized.mobile && customer.mobile && normalized.mobile !== customer.mobile) ||
      (normalized.email && customer.email && normalized.email !== normalizeEmail(customer.email)) ||
      (facebookId && savedFacebookId && facebookId !== savedFacebookId)) {
    return { kind: "CONFLICT", candidateIds, normalized };
  }
  return { kind: "MATCH", customer, normalized };
}

async function ensureIdentityClaims(
  database: CustomerIdentityDatabase,
  shopId: string,
  customerId: string,
  identity: NormalizedIdentity,
) {
  const values = identityValues(identity);
  if (values.length === 0) return [];
  const conditions = values.map(({ identifierType, value }) => and(
    eq(customerIdentityKeys.identifierType, identifierType),
    eq(customerIdentityKeys.identifierHash, identifierHash(identifierType, value)),
  ));
  const existing = await database
    .select({ identifierType: customerIdentityKeys.identifierType, identifierHash: customerIdentityKeys.identifierHash })
    .from(customerIdentityKeys)
    .where(and(eq(customerIdentityKeys.shopId, shopId), or(...conditions)));
  const existingKeys = new Set(existing.map((row) => `${row.identifierType}:${row.identifierHash}`));
  const claims = values
    .filter(({ identifierType, value }) => !existingKeys.has(`${identifierType}:${identifierHash(identifierType, value)}`))
    .map(({ identifierType, value }) => ({
      id: randomUUID(),
      shopId,
      customerId,
      identifierType,
      identifierHash: identifierHash(identifierType, value),
      createdAt: new Date().toISOString(),
    }));

  if (claims.length > 0) {
    await database.insert(customerIdentityKeys).values(claims).onConflictDoNothing({
      target: [customerIdentityKeys.shopId, customerIdentityKeys.identifierType, customerIdentityKeys.identifierHash],
    });
  }

  const rows = await database
    .select({ id: customerIdentityKeys.id, customerId: customerIdentityKeys.customerId, identifierType: customerIdentityKeys.identifierType, identifierHash: customerIdentityKeys.identifierHash })
    .from(customerIdentityKeys)
    .where(and(eq(customerIdentityKeys.shopId, shopId), or(...conditions)));
  const owners = [...new Set(rows.map((row) => row.customerId))];
  const conflictingOwners = owners.filter((ownerId) => ownerId !== customerId);
  if (conflictingOwners.length > 0 && claims.length > 0) {
    await database.delete(customerIdentityKeys).where(and(
      eq(customerIdentityKeys.shopId, shopId),
      eq(customerIdentityKeys.customerId, customerId),
      inArray(customerIdentityKeys.id, claims.map((claim) => claim.id)),
    ));
  }
  return conflictingOwners;
}

/** Removes only the claims an edit replaced. Claims taken over in a merge are on no current field and must stay (#715). */
async function removeReplacedIdentityClaims(
  database: CustomerIdentityDatabase,
  shopId: string,
  customerId: string,
  previous: NormalizedIdentity,
  next: NormalizedIdentity,
) {
  const kept = new Set(identityValues(next).map(({ identifierType, value }) => `${identifierType}:${value}`));
  const replaced = identityValues(previous).filter(({ identifierType, value }) => !kept.has(`${identifierType}:${value}`));
  if (replaced.length === 0) return;
  await database.delete(customerIdentityKeys).where(and(
    eq(customerIdentityKeys.shopId, shopId),
    eq(customerIdentityKeys.customerId, customerId),
    or(...replaced.map(({ identifierType, value }) => and(
      eq(customerIdentityKeys.identifierType, identifierType),
      eq(customerIdentityKeys.identifierHash, identifierHash(identifierType, value)),
    ))),
  ));
}

export function profileInputValues(profile: Partial<CustomerProfileFields> | undefined, current?: Partial<CustomerProfileFields>) {
  const values: Partial<CustomerProfileFields> = {};
  if (!profile) return values;
  for (const field of ["streetAddress", "postalCode", "city"] as const) {
    const value = profile[field];
    if (typeof value === "string" && value.trim()) values[field] = value.trim();
    else if (value === null && current?.[field] !== null && current?.[field] !== undefined) values[field] = null;
  }
  if (profile.preferredFulfillmentMethod !== undefined) values.preferredFulfillmentMethod = profile.preferredFulfillmentMethod;
  if (profile.preferredLanguage !== undefined) values.preferredLanguage = profile.preferredLanguage;
  return values;
}

export async function writeCustomerAudit(
  database: CustomerIdentityDatabase,
  shopId: string,
  customerId: string,
  actor: string,
  action: string,
  details: Record<string, unknown>,
  createdAt: string,
) {
  await database.insert(auditEntries).values({
    id: randomUUID(),
    shopId,
    actor,
    action,
    entityType: "customer",
    entityId: customerId,
    detailsJson: JSON.stringify(details),
    createdAt,
  });
}

export async function resolveCustomerIdentity(
  database: CustomerIdentityDatabase,
  input: CustomerIdentityInput,
): Promise<CustomerIdentityResult> {
  const profileSaveIntent = input.profileSaveIntent ?? "ORDER_ONLY";
  const consentChangeIntent = input.consentChangeIntent ?? "UNCHANGED";
  const lookup = await lookupCustomerIdentity(database, input);
  if (input.createOnly && lookup.kind === "MATCH") {
    throw new DomainError("CUSTOMER_ALREADY_EXISTS", "Contact information matches an existing customer.", 409, undefined, { customerId: lookup.customer.id });
  }
  let customer: typeof customers.$inferSelect | undefined;

  if (input.customerId) {
    customer = await database.query.customers.findFirst({
      where: and(eq(customers.shopId, input.shopId), eq(customers.id, input.customerId)),
    });
    if (!isCustomerLinkEligible(customer)) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    if (profileSaveIntent === "SAVE" && input.expectedVersion !== undefined && customer.version !== input.expectedVersion) {
      throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);
    }
    const otherCandidates = lookup.kind === "MATCH"
      ? [lookup.customer.id].filter((candidateId) => candidateId !== customer!.id)
      : lookup.kind === "CONFLICT"
        ? lookup.candidateIds.filter((candidateId) => candidateId !== customer!.id)
        : [];
    if (!input.settled && (otherCandidates.length > 0 || lookup.kind === "CONFLICT") &&
      !(lookup.kind === "CONFLICT" && lookup.candidateIds.length === 1 && lookup.candidateIds[0] === customer.id &&
        !lookup.normalized.mobile && !lookup.normalized.email && !stableFacebookId(lookup.normalized.facebookProfile))) {
      return { kind: "CONFLICT", candidateIds: [...new Set([customer.id, ...otherCandidates])] };
    }
  } else if (!input.settled && lookup.kind === "CONFLICT") {
    return { kind: "CONFLICT", candidateIds: lookup.candidateIds };
  } else if (!input.settled && lookup.kind === "MATCH") {
    customer = lookup.customer;
  }

  const actor = input.actor?.trim() || "system";
  if (customer && profileSaveIntent === "SAVE" && input.expectedVersion !== customer.version) {
    throw new DomainError("STALE_VERSION", "Select the current customer profile before replacing defaults.", 409);
  }
  const now = new Date().toISOString();
  const proposedAddress = profileInputValues(input.profile);
  const hasSubmittedAddress = Boolean(proposedAddress.streetAddress || proposedAddress.postalCode || proposedAddress.city);
  if (profileSaveIntent === "SAVE" && hasSubmittedAddress &&
    (!proposedAddress.streetAddress || !proposedAddress.postalCode || !proposedAddress.city)) {
    throw new DomainError("VALIDATION_ERROR", "Supply the complete address when saving order details to a customer profile.", 422);
  }

  if (!customer) {
    const profile = profileInputValues(input.profile);
    const id = randomUUID();
    const consentGranted = consentChangeIntent === "GRANT";
    const [created] = await database.insert(customers).values({
      id,
      shopId: input.shopId,
      name: input.name.trim(),
      mobile: lookup.normalized.mobile,
      email: lookup.normalized.email,
      facebookProfile: lookup.normalized.facebookProfile,
      matchStatus: "ACTIVE",
      marketingConsent: consentGranted,
      marketingConsentStatus: consentGranted ? "CONSENTED" : "NOT_CONSENTED",
      marketingConsentAt: consentGranted ? now : null,
      marketingConsentSource: consentGranted ? input.consentSource ?? "MANUAL" : null,
      marketingConsentUpdatedBy: consentGranted && input.consentSource !== "ORDER_FORM" ? actor : null,
      ...profile,
      notes: input.notes?.trim() || null,
      createdAt: now,
      updatedAt: now,
    }).returning();
    const identityConflicts = await ensureIdentityClaims(database, input.shopId, id, lookup.normalized);
    if (identityConflicts.length > 0) {
      await database.delete(customers).where(and(eq(customers.id, id), eq(customers.shopId, input.shopId)));
      const concurrent = await lookupCustomerIdentity(database, input);
      if (concurrent.kind === "MATCH" && input.createOnly) throw new DomainError("CUSTOMER_ALREADY_EXISTS", "Contact information matches an existing customer.", 409, undefined, { customerId: concurrent.customer.id });
      if (concurrent.kind === "MATCH") return { kind: "MATCH", customer: concurrent.customer };
      if (concurrent.kind === "CONFLICT") return { kind: "CONFLICT", candidateIds: concurrent.candidateIds };
      return { kind: "CONFLICT", candidateIds: identityConflicts };
    }
    await writeCustomerAudit(database, input.shopId, id, actor, "customer.created", { source: input.source ?? input.consentSource ?? "MANUAL" }, now);
    if (consentGranted) {
      await writeCustomerAudit(database, input.shopId, id, actor, "customer.marketing_consent_updated", {
        from: "NOT_CONSENTED",
        to: "CONSENTED",
        source: input.consentSource ?? "MANUAL",
      }, now);
    }
    return { kind: "NEW", customer: created };
  }

  if (input.preserveExistingProfile || input.consentSource === "ORDER_FORM") return { kind: "MATCH", customer };

  const nextMobile = customer.mobile ?? lookup.normalized.mobile;
  const nextEmail = customer.email ?? lookup.normalized.email;
  const nextFacebookProfile = customer.facebookProfile ?? lookup.normalized.facebookProfile;
  const proposedProfile = profileInputValues(input.profile, customer);
  const hasSavedAddress = Boolean(customer.streetAddress || customer.postalCode || customer.city);
  const nextProfile = profileSaveIntent === "SAVE"
    ? proposedProfile
    : {
        ...(!hasSavedAddress ? {
          streetAddress: proposedProfile.streetAddress,
          postalCode: proposedProfile.postalCode,
          city: proposedProfile.city,
        } : {}),
        preferredFulfillmentMethod: customer.preferredFulfillmentMethod === null ? proposedProfile.preferredFulfillmentMethod ?? undefined : undefined,
        preferredLanguage: customer.preferredLanguage === null ? proposedProfile.preferredLanguage ?? undefined : undefined,
      };
  const canGrant = consentChangeIntent === "GRANT" && !customer.marketingConsent;
  const canRevoke = consentChangeIntent === "REVOKE" && customer.marketingConsent;
  // What is saved already is not checked again: an old wrong number must not stop an order that did not write it.
  const normalizedNextIdentity = { mobile: canonicalMobile(nextMobile) ?? nextMobile, email: normalizeEmail(nextEmail), facebookProfile: nextFacebookProfile?.trim() || null };
  // A settled customer may share a saved detail with a second profile, which then holds the claim. Only what is new here must be free.
  const identityConflicts = await ensureIdentityClaims(database, input.shopId, customer.id, input.settled ? {
    mobile: customer.mobile ? null : normalizedNextIdentity.mobile, email: customer.email ? null : normalizedNextIdentity.email, facebookProfile: customer.facebookProfile ? null : normalizedNextIdentity.facebookProfile,
  } : normalizedNextIdentity);
  if (identityConflicts.length > 0) {
    return { kind: "CONFLICT", candidateIds: [...new Set([customer.id, ...identityConflicts])] };
  }

  const changedProfileFields = Object.entries(nextProfile)
    .filter(([field, value]) => value !== undefined && customer[field as keyof typeof customer] !== value)
    .map(([field]) => field);
  const identityChanged = customer.mobile !== nextMobile || customer.email !== nextEmail || customer.facebookProfile !== nextFacebookProfile;
  const changed = identityChanged || changedProfileFields.length > 0 || canGrant || canRevoke;
  if (!changed) {
    return { kind: "MATCH", customer };
  }

  const consentValues = canGrant || canRevoke
    ? {
        consentVersion: customer.consentVersion + 1,
        marketingConsent: canGrant,
        marketingConsentStatus: canGrant ? "CONSENTED" as const : "REVOKED" as const,
        marketingConsentAt: now,
        marketingConsentSource: input.consentSource ?? "MANUAL" as const,
        marketingConsentUpdatedBy: actor,
      }
    : {};
  const [updated] = await database.update(customers).set({
    mobile: nextMobile,
    email: nextEmail,
    facebookProfile: nextFacebookProfile,
    ...nextProfile,
    ...consentValues,
    version: sql`${customers.version} + 1`,
    updatedAt: now,
  }).where(and(
    eq(customers.id, customer.id),
    eq(customers.shopId, input.shopId),
    eq(customers.version, customer.version),
  )).returning();
  if (!updated) throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);
  if (identityChanged || changedProfileFields.length > 0) {
    await writeCustomerAudit(database, input.shopId, customer.id, actor, "customer.profile_updated", {
      changedFields: [...(identityChanged ? ["contact"] : []), ...changedProfileFields],
      source: input.consentSource ?? "MANUAL",
    }, now);
  }
  if (canGrant || canRevoke) {
    await writeCustomerAudit(database, input.shopId, customer.id, actor, "customer.marketing_consent_updated", {
      from: customer.marketingConsentStatus,
      to: updated.marketingConsentStatus,
      source: input.consentSource ?? "MANUAL",
    }, now);
  }
  return { kind: "MATCH", customer: updated };
}

export async function updateCustomerIdentityClaims(
  database: CustomerIdentityDatabase,
  shopId: string,
  customer: Pick<typeof customers.$inferSelect, "id" | "mobile" | "email" | "facebookProfile">,
  previous: Pick<typeof customers.$inferSelect, "mobile" | "email" | "facebookProfile">,
) {
  const identity = normalizedIdentity(customer);
  const conflicts = await ensureIdentityClaims(database, shopId, customer.id, identity);
  if (conflicts.length > 0) {
    throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Customer identifiers belong to another profile.", 409);
  }
  await removeReplacedIdentityClaims(database, shopId, customer.id, {
    mobile: canonicalMobile(previous.mobile), email: normalizeEmail(previous.email), facebookProfile: previous.facebookProfile,
  }, identity);
}

type Contacts = Partial<Pick<typeof customers.$inferSelect, "mobile" | "email" | "facebookProfile">>;
const CLAIMED = { MOBILE: "mobile", EMAIL: "email", FACEBOOK: "facebookProfile" } as const;
const identityOf = ({ mobile, email, facebookProfile }: Contacts): NormalizedIdentity => ({ mobile: canonicalMobile(mobile ?? null), email: normalizeEmail(email), facebookProfile: facebookProfile?.trim() || null });

/**
 * Keeps these contacts finding a customer whose fields do not hold them, as after two profiles were joined. A profile
 * from before claims has none to move, so its number would be forgotten with it (#921). What somebody holds stays theirs.
 */
export async function claimFreeContacts(tx: CustomerIdentityDatabase, shopId: string, customerId: string, contacts: Contacts) {
  const createdAt = new Date().toISOString();
  const claims = identityValues(identityOf(contacts)).map(({ identifierType, value }) => ({ id: randomUUID(), shopId, customerId, identifierType, identifierHash: identifierHash(identifierType, value), createdAt }));
  if (claims.length > 0) await tx.insert(customerIdentityKeys).values(claims).onConflictDoNothing();
}

/** Who holds each contact detail, also one taken over when profiles were joined, which is on no current field (#715). */
export async function findClaimHolders(database: Pick<Database, "select">, shopId: string, contacts: Contacts): Promise<Partial<Record<keyof Contacts, string>>> {
  const keys = keyConditions(identityOf(contacts));
  if (keys.length === 0) return {};
  const rows = await database.select({ type: customerIdentityKeys.identifierType, customerId: customerIdentityKeys.customerId }).from(customerIdentityKeys)
    .where(and(eq(customerIdentityKeys.shopId, shopId), or(...keys)));
  return Object.fromEntries(rows.map(({ type, customerId }) => [CLAIMED[type], customerId]));
}

const COMPARABLE: Record<keyof Contacts, (value: string | null) => string | null> = { mobile: canonicalMobile, email: normalizeEmail, facebookProfile: comparableFacebookProfile };
/** The same number, email or Facebook name, however it was written. Two empty ones are not the same. */
export function hasSameContact(field: keyof Contacts, one: string | null, other: string | null) {
  const value = COMPARABLE[field](one);
  return value !== null && value === COMPARABLE[field](other);
}

/** Takes these contact details off a profile, which may then have none left. An older number that a join brought leaves too. */
export async function freeContact(tx: CustomerIdentityDatabase, shopId: string, from: { id: string; version: number } & Required<Contacts>, contacts: Contacts, now: string) {
  const leaves = (field: keyof Contacts) => hasSameContact(field, from[field], contacts[field] ?? null);
  const [updated] = await tx.update(customers).set({
    ...(leaves("mobile") && { mobile: null }),
    ...(leaves("email") && { email: null }),
    ...(leaves("facebookProfile") && { facebookProfile: null }),
    version: from.version + 1, updatedAt: now,
  }).where(and(eq(customers.shopId, shopId), eq(customers.id, from.id), eq(customers.version, from.version))).returning({ id: customers.id });
  if (!updated) throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);
  const keys = keyConditions(identityOf(contacts));
  if (keys.length > 0) await tx.delete(customerIdentityKeys).where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.customerId, from.id), or(...keys)));
}

/** Replaces contact details of a profile. The caller has checked that nobody else has them, and counts the version. */
export async function saveContact(tx: CustomerIdentityDatabase, shopId: string, customer: { id: string } & Required<Contacts>, contacts: Contacts) {
  await tx.update(customers).set(contacts).where(and(eq(customers.shopId, shopId), eq(customers.id, customer.id)));
  // Only what changes must be free: another detail may be on a second profile as well, which then holds its claim.
  const conflicts = await ensureIdentityClaims(tx, shopId, customer.id, identityOf(contacts));
  if (conflicts.length > 0) throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Customer identifiers belong to another profile.", 409);
  await removeReplacedIdentityClaims(tx, shopId, customer.id, identityOf(customer), identityOf({ ...customer, ...contacts }));
}
