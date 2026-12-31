import { and, count, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customers, orders } from "@/db/schema";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { comparableFacebookProfile, canonicalMobile, findClaimHolders, freeContact, resolveCustomerIdentity, saveContact, stableFacebookId, writeCustomerAudit, type CustomerIdentityInput } from "./customer-identity";
import { distinctSecondNames, loadSecondNames, saveSecondNames } from "./customer-second-names";
import { isSameFullName, MAX_SECOND_NAMES, nameFits } from "./customer-search";
import { DomainError } from "./errors";
import { normalizeEmail } from "./order-input";

/** Who a staff order is for (#1176). When its details point to somebody else, one question waits for an answer before anything is saved. */

export const CONTACT_FIELDS = ["mobile", "email", "facebookProfile"] as const;
export type ContactField = typeof CONTACT_FIELDS[number];

type Reader = Pick<Database, "select">;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** An answer is about the customer as they were shown: `version` makes a customer that changed since ask again. */
export type CustomerAnswer =
  | { answer: "SHARED"; customerId: string; version: number }
  | { answer: "NEW_OWNER" | "SAVE" | "ONCE"; field: ContactField; customerId: string; version: number }
  | { answer: "NEW_CUSTOMER"; customerIds: string[] };

/** The same answers in a resent order. Their versions may differ: the order itself can have changed the customer. */
export const comparableAnswers = (answers: CustomerAnswer[]) => answers.map((item) => item.answer === "NEW_CUSTOMER" ? [item.answer, ...[...item.customerIds].sort()] : [item.answer, item.customerId, "field" in item ? item.field : null]);

export type AskedCustomer = { id: string; name: string; version: number; orders: number };
/** `saved` is null as well when the person may not read customers. */
export type CustomerQuestion =
  | { kind: "CHOOSE"; field: ContactField; customers: AskedCustomer[] }
  | { kind: "OWNER"; field: ContactField; customer: AskedCustomer; /** False for an older detail that came with a joined profile, which does not show it. */ isSaved: boolean }
  | { kind: "OTHER_OWNER"; field: ContactField; customer: AskedCustomer; owner: AskedCustomer; saved: string | null }
  | { kind: "NAME"; customer: AskedCustomer; sharesNumber: boolean }
  | { kind: "DETAIL"; field: ContactField; customer: AskedCustomer; saved: string | null }
  | { kind: "SAME_NAME"; customers: Array<AskedCustomer & { saved: string | null }> };
/** The order goes to this customer anyway; choosing them fills in the rest. `secondName` is who orders, when it is not the first name. */
export type CustomerOffer = { field: ContactField; customer: AskedCustomer; secondName: string | null };

export type OrderCustomerInput = {
  shopId: string; name: string; mobile: string | null; email: string | null; facebookProfile: string | null;
  customerId?: string; answers?: CustomerAnswer[];
  /** A past order never changes contact details, so it does not ask about them. */
  past: boolean;
  canReadCustomers?: boolean;
};

type Person = { id: string; name: string; secondNames: string[]; version: number; mobile: string | null; email: string | null; facebookProfile: string | null };
export type OrderCustomerPlan = {
  customerId: string | null;
  /** The contact details that leave their old profile. */
  moves: Array<{ field: ContactField; from: Person }>;
  sharedName: string | null;
  saves: ContactField[];
  /** Everybody who has the contact details of the chosen customer too. */
  candidateIds: string[];
  answers: CustomerAnswer[];
};

const SHOWN = 5;

async function loadPeople(database: Reader, shopId: string): Promise<Person[]> {
  const [rows, secondNames] = await Promise.all([
    database.select({ id: customers.id, name: customers.name, version: customers.version, mobile: customers.mobile, email: customers.email, facebookProfile: customers.facebookProfile }).from(customers).where(eq(customers.shopId, shopId)),
    loadSecondNames(database, shopId),
  ]);
  return rows.filter(isCustomerLinkEligible).map((row) => ({ ...row, secondNames: secondNames.get(row.id) ?? [] }));
}

const COMPARABLE = {
  mobile: canonicalMobile,
  email: (email: string | null) => normalizeEmail(email),
  facebookProfile: comparableFacebookProfile,
} satisfies Record<ContactField, (value: string | null) => string | null>;
const hasSame = (field: ContactField, one: string | null, other: string | null) => {
  const value = COMPARABLE[field](one);
  return value !== null && value === COMPARABLE[field](other);
};
const allNames = (person: Person) => [person.name, ...person.secondNames];

/** The open question, or what saving the order does. Changes nothing. */
export async function settleOrderCustomer(database: Reader, input: OrderCustomerInput): Promise<{ question: CustomerQuestion } | { plan: OrderCustomerPlan; offer: CustomerOffer | null }> {
  const { shopId, past, answers = [] } = input;
  const name = input.name.trim();
  const [people, claims] = await Promise.all([loadPeople(database, shopId), findClaimHolders(database, shopId, input)]);
  const written = CONTACT_FIELDS.filter((field) => input[field]);
  // Two people can write the same Facebook name, so it says who somebody is only when nothing better does.
  const isWeak = (field: ContactField) => field === "facebookProfile" && stableFacebookId(input.facebookProfile) === null;
  const owners = new Map(written.map((field) => [field, isWeak(field) && (input.mobile || input.email) ? []
    : people.filter((person) => hasSame(field, person[field], input[field]) || claims[field] === person.id)]));
  const ownersOf = (field: ContactField) => owners.get(field) ?? [];
  const fits = (person: Person) => allNames(person).some((saved) => nameFits(name, saved));

  const used: CustomerAnswer[] = [];
  /** Looks for an answer to a question about exactly this customer, and remembers that it counted. */
  const answered = (answer: Exclude<CustomerAnswer["answer"], "NEW_CUSTOMER">, person: Person, field?: ContactField) => {
    const found = answers.find((item) => item.answer === answer && item.customerId === person.id && item.version === person.version && (item.answer === "SHARED" || item.field === field));
    if (found && !used.includes(found)) used.push(found);
    return found !== undefined;
  };
  const show = async (shown: Person[]) => {
    const rows = await database.select({ id: orders.customerId, total: count() }).from(orders).where(and(eq(orders.shopId, shopId), inArray(orders.customerId, shown.map(({ id }) => id)))).groupBy(orders.customerId);
    return shown.map(({ id, name: saved, version }): AskedCustomer => ({ id, name: saved, version, orders: rows.find((row) => row.id === id)?.total ?? 0 }));
  };
  const readable = (value: string | null) => input.canReadCustomers ? value : null;
  const askSameName = async (same: Person[]) => {
    const shown = await show(same);
    const saved = new Map(same.map((person) => [person.id, readable(person.mobile ?? person.email ?? person.facebookProfile)]));
    return { question: { kind: "SAME_NAME" as const, customers: shown.map((person) => ({ ...person, saved: saved.get(person.id) ?? null })).sort((one, other) => other.orders - one.orders).slice(0, SHOWN) } };
  };
  const isNobodyOf = (same: Person[]) => {
    const found = answers.find((item) => item.answer === "NEW_CUSTOMER" && same.every(({ id }) => item.customerIds.includes(id)));
    if (found) used.push(found);
    return found !== undefined;
  };

  let customer = input.customerId === undefined ? undefined : people.find(({ id }) => id === input.customerId);
  if (input.customerId !== undefined && !customer) throw new DomainError("NOT_FOUND", "Customer not found", 404);
  const isChosen = customer !== undefined;
  const moves: OrderCustomerPlan["moves"] = [];
  let ownField: ContactField | undefined;
  if (!customer) {
    // The number of somebody whose name fits needs no question: the order is theirs.
    ownField = written.find((field) => !isWeak(field) && ownersOf(field).length === 1 && fits(ownersOf(field)[0]));
    customer = ownField && ownersOf(ownField)[0];
  }
  if (!customer) {
    for (const field of written) {
      const found = ownersOf(field);
      if (found.length === 0) continue;
      const same = isWeak(field) ? found.filter(fits) : [];
      if (same.length > 0 && name) {
        if (isNobodyOf(same)) continue;
        return askSameName(same);
      }
      if (found.length > 1) return { question: { kind: "CHOOSE", field, customers: (await show(found)).sort((one, other) => other.orders - one.orders) } };
      const [owner] = found;
      if (!name) { ownField = field; customer = owner; break; }
      if (answered("SHARED", owner)) { customer = owner; break; }
      if (past || !answered("NEW_OWNER", owner, field)) return { question: { kind: "OWNER", field, customer: (await show([owner]))[0], isSaved: hasSame(field, owner[field], input[field]) } };
      moves.push({ field, from: owner });
    }
  }

  let sharedName: string | null = null;
  const saves: ContactField[] = [];
  if (customer) {
    moves.length = 0;
    for (const field of written) {
      const found = ownersOf(field);
      if (found.length === 0 || found.includes(customer)) continue;
      const [shown, owner] = await show([customer, found[0]]);
      return { question: { kind: "OTHER_OWNER", field, customer: shown, owner, saved: readable(customer[field]) } };
    }
    if (name && !fits(customer)) {
      if (!answered("SHARED", customer)) return { question: { kind: "NAME", customer: (await show([customer]))[0], sharesNumber: hasSame("mobile", customer.mobile, input.mobile) } };
      sharedName = name;
    }
    if (!past) {
      for (const field of written) {
        if (!customer[field] || hasSame(field, customer[field], input[field])) continue;
        if (answered("SAVE", customer, field)) saves.push(field);
        else if (!answered("ONCE", customer, field)) return { question: { kind: "DETAIL", field, customer: (await show([customer]))[0], saved: readable(customer[field]) } };
      }
    }
  } else if (moves.length === 0 && written.length > 0) {
    const same = people.filter((person) => allNames(person).some((saved) => isSameFullName(saved, name)));
    if (same.length > 0 && !isNobodyOf(same)) return askSameName(same);
  }

  const secondName = customer && name && !nameFits(name, customer.name) && !sharedName ? customer.secondNames.find((saved) => nameFits(name, saved)) ?? null : null;
  return {
    plan: { customerId: customer?.id ?? null, moves, sharedName, saves, candidateIds: customer ? [...new Set([customer.id, ...[...owners.values()].flat().map(({ id }) => id)])] : [], answers: used },
    offer: customer && ownField && !isChosen ? { field: ownField, customer: (await show([customer]))[0], secondName } : null,
  };
}

/**
 * Finds the customer of a staff order, or makes them, inside the order's own transaction. Without an answer that fits, it
 * throws the question and the whole order is undone. `audit` goes into the order's own entry; it holds no names or contacts.
 */
export async function takeOrderCustomer(tx: Transaction, input: OrderCustomerInput & { actor: string; canWriteCustomers: boolean }, profile: Pick<CustomerIdentityInput, "profile" | "profileSaveIntent" | "expectedVersion" | "consentSource">) {
  const { shopId, actor, canWriteCustomers } = input;
  const settled = await settleOrderCustomer(tx, input);
  if ("question" in settled) throw new DomainError("CUSTOMER_QUESTION_OPEN", "Answer the question about the customer first.", 409, undefined, { question: settled.question });
  const { plan } = settled;
  if (plan.sharedName && (plan.sharedName.length < 2 || plan.sharedName.length > 120)) throw new DomainError("VALIDATION_ERROR", "Write a name of 2 to 120 letters.", 422, { customerName: "INVALID_NAME" });
  if (!canWriteCustomers && (plan.moves.length > 0 || plan.sharedName || plan.saves.length > 0)) throw new DomainError("FORBIDDEN", "Permission required: customers.write", 403);

  const now = new Date().toISOString();
  for (const [from, moved] of Map.groupBy(plan.moves, (move) => move.from)) {
    await freeContact(tx, shopId, from, Object.fromEntries(moved.map(({ field }) => [field, input[field]])), now);
    await writeCustomerAudit(tx, shopId, from.id, actor, "customer.updated", { changedFields: ["contact"] }, now);
  }
  const identity = await resolveCustomerIdentity(tx, {
    shopId, actor, name: input.name, mobile: input.mobile, email: input.email, facebookProfile: input.facebookProfile,
    customerId: plan.customerId, settled: true, preserveExistingProfile: input.past || !canWriteCustomers, ...profile,
  });
  // Nobody else can have taken the details: this transaction holds the write lock since it looked.
  if (identity.kind === "CONFLICT") throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Customer identifiers match multiple profiles.", 409);
  if (plan.sharedName || plan.saves.length > 0) {
    if (plan.saves.length > 0) await saveContact(tx, shopId, identity.customer, Object.fromEntries(plan.saves.map((field) => [field, input[field]])));
    if (plan.sharedName) {
      const before = (await loadSecondNames(tx, shopId, identity.customer.id)).get(identity.customer.id) ?? [];
      const after = distinctSecondNames([...before, plan.sharedName], identity.customer.name);
      if (after.length > MAX_SECOND_NAMES) throw new DomainError("VALIDATION_ERROR", `A customer can have ${MAX_SECOND_NAMES} other names. Remove one from the profile first.`, 422, { customerName: "TOO_MANY_NAMES" });
      await saveSecondNames(tx, { shopId, id: identity.customer.id }, before, after, now);
    }
    await tx.update(customers).set({ version: identity.customer.version + 1, updatedAt: now }).where(and(eq(customers.shopId, shopId), eq(customers.id, identity.customer.id)));
    await writeCustomerAudit(tx, shopId, identity.customer.id, actor, "customer.updated", { changedFields: [...(plan.saves.length > 0 ? ["contact"] : []), ...(plan.sharedName ? ["secondNames"] : [])] }, now);
  }
  return {
    customerId: identity.customer.id,
    audit: {
      ...(plan.answers.length > 0 && { customerAnswers: plan.answers }),
      ...(input.customerId && plan.candidateIds.length > 1 && { identityResolution: { customerId: input.customerId, candidateIds: plan.candidateIds } }),
    },
  };
}
