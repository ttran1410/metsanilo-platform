import { useEffect, useState } from "react";
import { isEnoughToSearch, markMatches, matchCustomer, secondNamesText, type CustomerMatchedField, type CustomerSearchField } from "@/domain/customer-search";
import { formatPhone } from "@/domain/phone-number";
import { countOrders, LevelBadge } from "../../customers/customer-presentation";
import type { CustomerRow } from "../../customers/types/customer-row";
import { adminRequest } from "../../shared/admin-response";
import { shopCountry } from "../../shared/shop-location";
import { orderDay } from "../list/order-presentation";

/** Finding a saved customer while somebody types: in the order forms (#1174) and to change the customer of an order (#1178). */

const SHOWN = 5;

/** The five best customers for what is typed. Nothing is asked before two letters or three numbers. */
export function useSavedCustomerSearch(typed: string, field: CustomerSearchField, { enabled = true, chosen }: { enabled?: boolean; /** Never offered again. */ chosen?: CustomerRow | { id: string } | null } = {}) {
  /** `customers` is null when that search failed. */
  const [found, setFound] = useState<{ term: string; customers: CustomerRow[] | null; total: number } | null>(null);
  const [tries, setTries] = useState(0);
  const term = typed.trim();
  const asks = enabled && isEnoughToSearch(term);
  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // One more than it shows, because the chosen customer can be among them.
      void adminRequest<{ items: CustomerRow[]; total: number }>(`/api/admin/customers?${new URLSearchParams({ q: term, field, limit: String(SHOWN + 1) })}`, { signal: controller.signal })
        .then(({ items, total }) => ({ term, customers: items, total }), () => ({ term, customers: null, total: 0 }))
        .then((answer) => { if (!controller.signal.aborted) setFound(answer); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [asks, term, field, tries]);
  const answered = asks && found?.term === term;
  // Until the answer comes, the customers from before stay while they still match, so the list does not blink.
  const others = (asks && found?.customers || []).filter(({ id }) => id !== chosen?.id);
  const matchOf = (customer: CustomerRow) => matchCustomer(term, customer, shopCountry(), field);
  const matches = others.flatMap((customer) => { const match = matchOf(customer); return match ? [{ customer, matched: match.fields }] : []; }).slice(0, SHOWN);
  const isChosenFound = chosen && ("name" in chosen ? matchOf(chosen) !== null : found?.customers?.some(({ id }) => id === chosen.id));
  return {
    term, answered, matches, /** Another one after each search. */ answer: found, failed: answered && found.customers === null,
    more: answered && found.customers ? found.total - (isChosenFound ? 1 : 0) - matches.length : 0,
    retry: () => { setFound(null); setTries(tries + 1); },
  };
}

const Marked = ({ query, text, phone }: { query: string; text: string; phone?: string }) => markMatches(query, text, shopCountry(), phone).map(({ text: part, found }, index) => found ? <mark key={index}>{part}</mark> : part);
export const lastOrder = ({ metrics }: CustomerRow) => metrics?.lastFulfillmentDate && `Last order ${orderDay(metrics.lastFulfillmentDate)}`;

/** Who it is, and why the customer is in the list when the name and number do not show it. */
export function FoundCustomer({ customer, query, matched }: { customer: CustomerRow; query: string; matched: Set<CustomerMatchedField> }) {
  const { name, mobile, email, facebookProfile, city, metrics } = customer;
  const last = lastOrder(customer);
  return <>
    <span><strong><Marked query={query} text={name} /></strong> <LevelBadge level={metrics?.level} /> {metrics && <em>{countOrders(metrics.totalOrders)}</em>}</span>{" "}
    <small>{mobile ? <Marked query={query} text={formatPhone(mobile)} phone={mobile} /> : "No phone saved"}{city && `, ${city}`}{last && `. ${last}`}</small>{" "}
    {customer.secondNames?.length ? <small>Also orders: <Marked query={query} text={secondNamesText(customer)} /></small> : null}{" "}
    {matched.has("email") && email && <small>Email: <Marked query={query} text={email} /></small>}{" "}
    {matched.has("facebookProfile") && facebookProfile && <small>Facebook: <Marked query={query} text={facebookProfile} /></small>}
  </>;
}
