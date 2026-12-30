"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { adminRequest } from "../shared/admin-response";
import { customerSearchTerm } from "../shared/customer-search-term";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import type { CustomerRow } from "./types/customer-row";
import "./customer-profile-picker.css";

const FOUND = 10;
/** `customers` is null when that search failed. `more` when the server had to stop at the limit. */
type Found = { term: string; customers: CustomerRow[] | null; more: boolean };

const contacts = ({ mobile, email, facebookProfile, city }: CustomerRow) => [mobile, email, !mobile && !email && facebookProfile, city].filter(Boolean).join(", ");

/** Searches saved customers while somebody types. The parent keeps the choice; `chosenId` marks it in the list. */
export function CustomerProfilePicker({ chosenId, autoFocus, onSelect }: { chosenId?: string; autoFocus?: boolean; onSelect: (customer: CustomerRow) => void }) {
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [tries, setTries] = useState(0);
  const term = customerSearchTerm(typed);
  const asks = term.length >= 2;
  useEffect(() => {
    if (!asks) return;
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void adminRequest<{ items: CustomerRow[] }>(`/api/admin/customers?${new URLSearchParams({ q: term, limit: String(FOUND) })}`, { signal: request.signal })
        .then(({ items }) => ({ term, customers: items.filter(isCustomerLinkEligible), more: items.length === FOUND }), () => ({ term, customers: null, more: false }))
        .then((answer) => { if (!request.signal.aborted) setFound(answer); });
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [asks, term, tries]);
  const answer = asks && found?.term === term ? found : null;
  const customers = answer?.customers;

  return (
    <div className="ui-customer-picker" aria-busy={(asks && !answer) || undefined}>
      {/* Enter must not send the form around it. */}
      <AdminField label="Find a customer">{(control) => <input {...control} type="search" autoFocus={autoFocus} autoComplete="off" maxLength={160} placeholder="Name, phone or email" value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />}</AdminField>
      <p role="status" className={customers?.length ? "sr-only" : undefined}>{!asks ? "Write at least 2 letters or numbers." : !answer ? "Searching…" : !customers ? "" : customers.length === 0 ? "No customer matches." : `${customers.length} ${customers.length === 1 ? "customer" : "customers"} found.`}</p>
      {answer && !customers && <AdminNote kind="blocking-error" text="Customers could not be searched." action={<AdminButton size="small" onClick={() => { setFound(null); setTries(tries + 1); }}>Try again</AdminButton>} />}
      {customers && customers.length > 0 && <ul aria-label="Customers found">{customers.map((customer) => {
        const chosen = customer.id === chosenId;
        return <li key={customer.id} data-chosen={chosen || undefined}><span><strong>{customer.name}</strong><small>{contacts(customer)}</small></span><AdminButton size="small" aria-label={`${chosen ? "Chosen" : "Choose"} ${customer.name}`} icon={chosen && <Check aria-hidden="true" />} onClick={() => onSelect(customer)}>{chosen ? "Chosen" : "Choose"}</AdminButton></li>;
      })}</ul>}
      {answer?.more && <p>Only the first {FOUND} show. Write more to narrow the search.</p>}
    </div>
  );
}
