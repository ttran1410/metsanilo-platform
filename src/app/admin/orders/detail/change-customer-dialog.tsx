import { useState } from "react";
import { Check, Info } from "lucide-react";
import { isEnoughToSearch, secondNamesText } from "@/domain/customer-search";
import { countOrders } from "../../customers/customer-presentation";
import type { CustomerRow } from "../../customers/types/customer-row";
import { AdminDialog } from "../../presentation";
import { AdminButton, AdminField } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import type { OrderFailure } from "../actions/order-page-requests";
import { readable } from "../form/question-box";
import { lastOrder, useSavedCustomerSearch } from "../form/saved-customer-search";
import type { OrderDetail } from "./order-detail-query";
import "../form/order-form.css";

/** Gives the order to another saved customer (#1178). Neither profile changes. */
export function ChangeCustomerDialog({ detail: { order, savedUnder }, saving, failure, onChange, onClose }: {
  detail: OrderDetail; saving: boolean; failure: OrderFailure | null; onClose: () => void;
  onChange: (payload: { expectedVersion: number; customerId: string; writeDetails: boolean }, name: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [chosen, setChosen] = useState<CustomerRow | null>(null);
  const [writeDetails, setWriteDetails] = useState(true);
  const [missing, setMissing] = useState(false);
  const { matches, answered, failed, more, retry } = useSavedCustomerSearch(typed, "name", { chosen: order.customerId ? { id: order.customerId } : null });
  const from = order.customerId && (savedUnder ?? order.customerName);
  const status = failed ? "The customers did not load." : answered && matches.length === 0 ? "No saved customer matches. For a new customer, correct the name and number under Edit."
    : more > 0 ? `${more} more. Write more to narrow the search.` : "";
  function submit() {
    if (!chosen) return setMissing(true);
    onChange({ expectedVersion: order.version, customerId: chosen.id, writeDetails }, chosen.name);
  }
  return (
    <AdminDialog title="Change customer" description={[order.publicReference, order.customerName, order.mobile && readable(order.mobile)].filter(Boolean).join(", ")} busy={saving} onClose={onClose} onSubmit={submit}
      actions={<AdminButton type="submit" kind="main" saving={saving}>Change customer</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <div className="ui-order-customers">
        <AdminField label="Find the right customer" error={missing ? "Find a customer and choose one." : undefined} hint={typed.trim() && !isEnoughToSearch(typed) ? "Write at least 2 letters or 3 numbers." : undefined}>
          {(control) => <input {...control} type="search" autoComplete="off" placeholder="Name, phone or email" value={typed} onChange={(event) => { setTyped(event.target.value); setMissing(false); }} />}
        </AdminField>
        {matches.length > 0 && <ul aria-label="Customers found">{matches.map(({ customer }) => {
          const { id, name, mobile, email, metrics, secondNames } = customer;
          const isChosen = id === chosen?.id;
          const last = lastOrder(customer);
          return (
            <li key={id} data-chosen={isChosen || undefined}>
              <p><strong>{name}</strong><small>{[mobile ? readable(mobile) : email || "No phone saved", metrics && countOrders(metrics.totalOrders)].filter(Boolean).join(", ")}{last && `. ${last}`}</small>{secondNames?.length ? <small>Also orders: {secondNamesText(customer)}</small> : null}</p>
              <AdminButton size="small" aria-pressed={isChosen} aria-label={`${isChosen ? "Chosen" : "Choose"}: ${name}`} icon={isChosen && <Check aria-hidden="true" />} onClick={() => { setChosen(customer); setMissing(false); }}>{isChosen ? "Chosen" : "Choose"}</AdminButton>
            </li>
          );
        })}</ul>}
        <p role="status">{status}</p>
        {failed && <AdminButton size="small" onClick={retry}>Try again</AdminButton>}
      </div>
      <div role="status">{chosen && <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{from ? `The order moves from ${from} to ${chosen.name}.` : `The order is saved under ${chosen.name}.`}</p></div>}</div>
      {chosen && <label className="ui-entry-check"><input type="checkbox" checked={writeDetails} onChange={(event) => setWriteDetails(event.target.checked)} />Write {chosen.name}’s name and contact details on the order too</label>}
    </AdminDialog>
  );
}
