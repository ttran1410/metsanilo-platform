"use client";

import { useState } from "react";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import type { CustomerRow } from "./types/customer-row";

export function CustomerProfilePicker({ onSelect }: { onSelect: (customer: CustomerRow) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CustomerRow[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function search() {
    setBusy(true);
    setResults([]);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/customers?q=${encodeURIComponent(query.trim())}&limit=10`);
      if (!response.ok) throw new Error();
      const body = await response.json() as { data: { items: CustomerRow[] } };
      const eligibleProfiles = body.data.items.filter(isCustomerLinkEligible);
      setResults(eligibleProfiles);
      if (!eligibleProfiles.length) setMessage("No matching customer profiles.");
    } catch {
      setMessage("Could not search customer profiles.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    <label className="field">
      <span>Find a customer profile</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (!busy && query.trim().length >= 2) void search();
      }} />
    </label>
    <button className="btn btn-secondary" type="button" disabled={busy || query.trim().length < 2} onClick={() => void search()}>Search customers</button>
    {message && <p role="status">{message}</p>}
    {results.length > 0 && <ul className="space-y-1">
      {results.map((customer) => <li key={customer.id}>
        <button className="btn btn-secondary" type="button" onClick={() => {
          onSelect(customer);
          setResults([]);
        }}>
          {customer.name} {customer.mobile || customer.email || customer.facebookProfile}
        </button>
      </li>)}
    </ul>}
  </div>;
}
