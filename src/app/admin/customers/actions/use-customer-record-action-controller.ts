"use client";

import { anonymizeCustomerRecord } from "./customer-retention-admin-actions";
import { mergeCustomerProfiles } from "./customer-merge-admin-actions";

export const ANONYMIZED_MESSAGE = "Customer personal contact data anonymized. Order ledger totals preserved for accounting.";

export function useCustomerRecordActionController({ setError, setMessage, refresh }: { setError: (message: string) => void; setMessage: (message: string) => void; refresh: (customerId?: string) => Promise<void> }) {
  async function request(path: string, init: RequestInit, fallback: string, success: string, customerId?: string) {
    try {
      const response = await fetch(path, init);
      const body = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) return setError(body.message ?? fallback);
      setMessage(success);
      await refresh(customerId);
    } catch { setError("An unexpected network error occurred."); }
  }
  async function requestAction(action: () => Promise<void>, fallback: string, success: string, customerId?: string) {
    try {
      await action();
      setMessage(success);
      await refresh(customerId);
    } catch (error) { setError(error instanceof Error ? error.message : fallback); }
  }
  return {
    saveNote: (customerId: string, notes: string, expectedVersion: number) => request(`/api/admin/customers/${customerId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "notes", notes, expectedVersion }) }, "Could not save note.", "Pinned staff note saved.", customerId),
    anonymize: (customerId: string) => requestAction(() => anonymizeCustomerRecord(customerId), "Anonymization failed.", ANONYMIZED_MESSAGE),
  };
}

export type CustomerSaveInput = {
  id?: string;
  expectedVersion?: number;
  expectedConsentVersion?: number;
  name: string;
  mobile: string;
  email: string;
  facebookProfile: string;
  streetAddress: string | null;
  postalCode: string | null;
  city: string | null;
  preferredFulfillmentMethod: "PICKUP" | "DELIVERY" | null;
  preferredLanguage: "fi" | "en" | null;
  marketingConsent?: boolean;
  notes: string;
};

export type CustomerSaveResult = { ok: true } | { ok: false; message: string; existingCustomerId?: string };

export async function saveCustomer(input: CustomerSaveInput): Promise<CustomerSaveResult> {
  try {
    const response = await fetch(input.id ? `/api/admin/customers/${input.id}` : "/api/admin/customers", { method: input.id ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, ...(input.id ? { action: "update" } : {}) }) });
    const body = await response.json().catch(() => ({})) as { message?: string; code?: string; detail?: { customerId?: unknown } };
    if (response.ok) return { ok: true };
    const customerId = body.detail?.customerId;
    return {
      ok: false, message: body.message ?? "Could not save customer profile.",
      existingCustomerId: body.code === "CUSTOMER_ALREADY_EXISTS" && typeof customerId === "string" ? customerId : undefined,
    };
  } catch { return { ok: false, message: "An unexpected network error occurred." }; }
}

export async function mergeCustomers(primaryId: string, duplicateId: string, reason: string, confirmProfilePrecedence?: boolean, primaryVersion?: number, duplicateVersion?: number): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await mergeCustomerProfiles(primaryId, duplicateId, reason, confirmProfilePrecedence, primaryVersion, duplicateVersion);
    return { ok: true };
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : "An unexpected network error occurred." }; }
}
