import { AdminRequestError, adminRequest } from "../shared/admin-response";
import type { CustomerProfile } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";

export const customerPath = (id: string) => `/api/admin/customers/${encodeURIComponent(id)}`;
const send = <Answer = unknown>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

export const loadCustomer = (id: string) => adminRequest<CustomerProfile>(customerPath(id), { cache: "no-store" });

export type CustomerValues = {
  name: string; mobile: string | null; email: string | null; facebookProfile: string | null;
  streetAddress: string | null; postalCode: string | null; city: string | null;
  preferredFulfillmentMethod: "PICKUP" | "DELIVERY" | null; preferredLanguage: "fi" | "en" | null;
  notes: string | null; /** Left out unless it changed: it needs its own permission. */ marketingConsent?: boolean;
};
export const createCustomer = (values: CustomerValues) => send<CustomerRow>("/api/admin/customers", "POST", values);
export const saveCustomer = ({ id, version, consentVersion }: CustomerRow, values: CustomerValues) => send<CustomerRow>(customerPath(id), "PATCH", { action: "update", expectedVersion: version, expectedConsentVersion: consentVersion, ...values });
export const saveCustomerNote = (id: string, notes: string, expectedVersion: number | undefined) => send<CustomerRow>(customerPath(id), "PATCH", { action: "notes", notes, expectedVersion });

export const joinCustomers = (keep: CustomerRow, other: CustomerRow, reason: string, confirmProfilePrecedence: boolean) => send<CustomerRow>(customerPath(keep.id), "PATCH", { action: "merge", duplicateId: other.id, reason, confirmProfilePrecedence, primaryVersion: keep.version, duplicateVersion: other.version });
export const keepBothCustomers = (id: string, duplicateId: string, reason: string) => send(`${customerPath(id)}/identity`, "POST", { action: "KEEP_SEPARATE", duplicateId, reason });

export type ContactChannel = "PHONE" | "WHATSAPP" | "SMS" | "OTHER";
export const confirmContact = (id: string, channel: ContactChannel) => send(`${customerPath(id)}/contact-confirmation`, "POST", { channel });
export const renewContact = (id: string) => send(`${customerPath(id)}/contact-confirmation/renew`, "POST");
export const holdCustomer = (id: string, day: string, reason: string) => send(`${customerPath(id)}/retention-hold`, "POST", { until: `${day}T23:59:59.000Z`, reason });
export const releaseHold = (id: string) => send(`${customerPath(id)}/retention-hold`, "DELETE");
export const eraseCustomer = (id: string) => send(customerPath(id), "POST");

export type CustomerFailure = { title: string; text: string; code?: string };
/** `title` says what did not happen, such as "Not saved." */
export function customerFailure(error: unknown, title: string): CustomerFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again." };
  return { title, text: error.message, code: error.code };
}
