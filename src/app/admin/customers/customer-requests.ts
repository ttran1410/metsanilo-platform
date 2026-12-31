import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { conflictOf, conflictText } from "../shared/conflict-text";
import { CUSTOMER_FIELD_NAMES } from "./[id]/customer-activity";
import type { CustomerProfile } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";

export const customerPath = (id: string) => `/api/admin/customers/${encodeURIComponent(id)}`;
const send = <Answer = unknown>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

export const loadCustomer = (id: string) => adminRequest<CustomerProfile>(customerPath(id), { cache: "no-store" });

export type CustomerValues = {
  name: string; /** All of them. Only a saved customer has any. */ secondNames?: string[]; /** Left out unless it changed. */ mobile?: string | null; email: string | null; facebookProfile: string | null;
  streetAddress: string | null; postalCode: string | null; city: string | null;
  preferredFulfillmentMethod: "PICKUP" | "DELIVERY" | null; preferredLanguage: "fi" | "en" | null;
  notes: string | null; /** Left out unless it changed: it needs its own permission. */ marketingConsent?: boolean;
};
export const createCustomer = (values: CustomerValues) => send<CustomerRow>("/api/admin/customers", "POST", values);
export const saveCustomer = ({ id, version, updatedAt, consentVersion }: CustomerRow, values: CustomerValues) => send<CustomerRow>(customerPath(id), "PATCH", { action: "update", expectedVersion: version, expectedUpdatedAt: updatedAt, expectedConsentVersion: consentVersion, ...values });
export const saveCustomerNote = (id: string, notes: string, { version, updatedAt }: Partial<Pick<CustomerRow, "version" | "updatedAt">>) => send<CustomerRow>(customerPath(id), "PATCH", { action: "notes", notes, expectedVersion: version, expectedUpdatedAt: updatedAt });

export const joinCustomers = (keep: CustomerRow, other: CustomerRow, reason: string, { keepOtherName, confirmProfilePrecedence }: { /** Undefined when nobody had to say it. */ keepOtherName?: boolean; confirmProfilePrecedence: boolean }) => send<CustomerRow>(customerPath(keep.id), "PATCH", { action: "merge", duplicateId: other.id, reason, keepOtherName, confirmProfilePrecedence, primaryVersion: keep.version, primaryUpdatedAt: keep.updatedAt, duplicateVersion: other.version, duplicateUpdatedAt: other.updatedAt });
export const keepBothCustomers = (id: string, duplicateId: string, reason: string) => send(`${customerPath(id)}/identity`, "POST", { action: "KEEP_SEPARATE", duplicateId, reason });

export type ContactChannel = "PHONE" | "WHATSAPP" | "SMS" | "OTHER";
export const confirmContact = (id: string, channel: ContactChannel) => send(`${customerPath(id)}/contact-confirmation`, "POST", { channel });
export const renewContact = (id: string) => send(`${customerPath(id)}/contact-confirmation/renew`, "POST");
export const holdCustomer = (id: string, day: string, reason: string) => send(`${customerPath(id)}/retention-hold`, "POST", { until: `${day}T23:59:59.000Z`, reason });
export const releaseHold = (id: string) => send(`${customerPath(id)}/retention-hold`, "DELETE");
export const eraseCustomer = (id: string) => send(customerPath(id), "POST");

export type CustomerFailure = { title: string; text: string; code?: string; /** For a profile somebody else changed first: who changed what. */ changed?: string };
/** `title` says what did not happen, such as "Not saved.", and `what` is what somebody else changed when the server names no fields. */
export function customerFailure(error: unknown, title: string, what = "this profile"): CustomerFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again." };
  const conflict = conflictOf(error);
  const changed = conflict && conflictText(conflict, CUSTOMER_FIELD_NAMES, what);
  return { title, text: changed ? `${changed} The latest version did not load. Try again.` : error.message, code: error.code, changed };
}
