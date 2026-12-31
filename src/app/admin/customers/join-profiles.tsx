"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { ArrowRightLeft, CircleAlert } from "lucide-react";
import { isSameName, secondNamesText } from "@/domain/customer-search";
import { formatPhone, phoneDigits } from "@/domain/phone-number";
import { AdminDialog } from "../presentation";
import { orderMoney } from "../orders/list/order-presentation";
import { AdminButton, AdminField } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { addressText, countOrders, languageText, methodText } from "./customer-presentation";
import { customerFailure, joinCustomers, keepBothCustomers, loadCustomer, type CustomerFailure } from "./customer-requests";
import type { CustomerProfile } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";

const consentText = ({ marketingConsent }: CustomerRow) => marketingConsent ? "Agreed" : "Not agreed";
/** The saved choices of the two that disagree. Only the ones of the kept profile stay, so somebody must say that this is right. */
function conflicts(keep: CustomerRow, other: CustomerRow) {
  const differs = (...fields: Array<"streetAddress" | "postalCode" | "city" | "preferredFulfillmentMethod" | "preferredLanguage">) => fields.some((field) => keep[field] && other[field] && keep[field] !== other[field]);
  return [
    ...(differs("streetAddress", "postalCode", "city") ? ["address"] : []),
    ...(differs("preferredFulfillmentMethod") ? ["usual handover"] : []),
    ...(differs("preferredLanguage") ? ["language"] : []),
    ...(keep.marketingConsentStatus !== other.marketingConsentStatus ? ["answer about offers"] : []),
  ];
}

export type JoinedCustomer = { id: string; name: string };

/** Two profiles side by side, always read again from the server, because the lists show older ones. */
export function useJoin(firstId: string, secondId: string, onJoined: (kept: JoinedCustomer) => void) {
  const [pair, setPair] = useState<{ keep: CustomerProfile; other: CustomerProfile } | null>(null);
  const [failure, setFailure] = useState<CustomerFailure | null>(null);
  const [reason, setReason] = useState("");
  /** Whether the two names are two people who share the profile, or one person. */
  const [people, setPeople] = useState<"two" | "one" | null>(null);
  const [detailsChecked, setDetailsChecked] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback((keepId: string, otherId: string) => Promise.all([loadCustomer(keepId), loadCustomer(otherId)]).then(
    ([keep, other]) => { setPair({ keep, other }); setFailure(null); },
    (error) => setFailure({ ...customerFailure(error, "The profiles did not load."), title: "The profiles did not load.", text: "One of them may be gone. Try again.", code: "NOT_LOADED" }),
  ), []);
  useEffect(() => { void load(firstId, secondId); }, [firstId, load, secondId]);

  const keep = pair?.keep.customer;
  const other = pair?.other.customer;
  const uncheck = () => { setPeople(null); setDetailsChecked(false); setTried(false); };
  // The same question as in `mergeCustomers`, which refuses to join without the answer.
  const asksPeople = keep && other ? ![keep.name, ...keep.secondNames ?? []].some((name) => isSameName(name, other.name)) : false;
  const lost = keep && other ? conflicts(keep, other) : [];
  /** The profiles must be read again before anything else. */
  const mustCompare = failure !== null && ["STALE_VERSION", "CUSTOMER_MERGE_REVIEW_REQUIRED", "NOT_LOADED"].includes(failure.code ?? "");

  async function compareAgain() {
    setBusy(true);
    uncheck();
    await load(keep?.id ?? firstId, other?.id ?? secondId);
    setBusy(false);
  }
  async function join() {
    if (!pair || !keep || !other || busy) return;
    if (mustCompare) return compareAgain();
    setTried(true);
    if (!reason.trim() || (asksPeople && !people) || (lost.length > 0 && !detailsChecked)) return;
    setBusy(true);
    setFailure(null);
    try {
      await joinCustomers(keep, other, reason.trim(), { ...(asksPeople && { keepOtherName: people === "two" }), confirmProfilePrecedence: detailsChecked });
      showAdminToast(`Joined. ${keep.name} now has ${countOrders(pair.keep.metrics.totalOrders + pair.other.metrics.totalOrders)}.`, { href: `/admin/customers/${keep.id}`, label: "Open profile" });
      window.dispatchEvent(new Event("metsanilo:customers-updated"));
      onJoined({ id: keep.id, name: keep.name });
    } catch (error) {
      const refused = customerFailure(error, "Not joined.", "one of the profiles");
      setFailure(refused.changed ? { ...refused, text: `${refused.changed} Compare the profiles again.` }
        : refused.code === "CUSTOMER_MERGE_REVIEW_REQUIRED" ? { ...refused, text: "One of the profiles changed after you opened this. Compare them again." }
        : refused.code === "CONFLICT_REVIEW" ? { ...refused, text: `${other.name} confirmed contact details that this would lose. Keep the other one instead.` }
          : refused);
    } finally { setBusy(false); }
  }
  return {
    pair, failure, reason, setReason, busy, tried, mustCompare, asksPeople, lost,
    people, setPeople, detailsChecked, setDetailsChecked,
    swap: () => { setPair((old) => old && { keep: old.other, other: old.keep }); uncheck(); setFailure(null); },
    submit: () => void (mustCompare ? compareAgain() : join()),
  };
}
type Join = ReturnType<typeof useJoin>;

const none = <span className="ui-customer-quiet">None</span>;
function Row({ label, keep, other, mark }: { label: string; keep: ReactNode; other: ReactNode; mark?: "added" | "not kept" }) {
  return <tr><th scope="row">{label}</th><td>{keep || none}</td><td>{other || none}{mark && <span className="ui-customer-quiet"> ({mark})</span>}</td></tr>;
}

/** What is kept, what is added and what is lost, then the reason. */
export function JoinFields({ join, phone }: { join: Join; phone: boolean }) {
  const { pair, failure } = join;
  if (!pair) return failure ? <AdminNote kind="blocking-error" title={failure.title} text={failure.text} /> : <p role="status" className="ui-customer-quiet">Loading both profiles</p>;
  const keep = pair.keep.customer;
  const other = pair.other.customer;
  const contact = (field: "email" | "facebookProfile") => other[field] ? !keep[field] ? "added" as const : keep[field]!.toLowerCase() !== other[field]!.toLowerCase() ? "not kept" as const : undefined : undefined;
  const phoneMark = other.mobile ? !keep.mobile ? "added" as const : phoneDigits(keep.mobile) !== phoneDigits(other.mobile) ? "not kept" as const : undefined : undefined;
  const choice = (label: string, text: (customer: CustomerRow) => string) => text(keep) !== text(other) && <Row label={label} keep={text(keep)} other={text(other)} mark={text(other) ? "not kept" : undefined} />;
  return <>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
    <table className="ui-customer-join">
      <thead><tr><td /><th scope="col">Keep</th><th scope="col">Joins into it</th></tr></thead>
      <tbody>
        <Row label="Name" keep={<strong>{keep.name}</strong>} other={other.name} />
        {(keep.secondNames?.length || other.secondNames?.length) ? <Row label="Also orders" keep={secondNamesText(keep)} other={secondNamesText(other)} mark={other.secondNames?.length ? "added" : undefined} /> : null}
        <Row label="Phone" keep={keep.mobile && formatPhone(keep.mobile)} other={other.mobile && formatPhone(other.mobile)} mark={phoneMark} />
        <Row label="Email" keep={keep.email} other={other.email} mark={contact("email")} />
        {(keep.facebookProfile || other.facebookProfile) && <Row label="Facebook" keep={keep.facebookProfile} other={other.facebookProfile} mark={contact("facebookProfile")} />}
        {choice("Address", addressText)}
        {choice("Handover", ({ preferredFulfillmentMethod }) => methodText(preferredFulfillmentMethod))}
        {choice("Language", ({ preferredLanguage }) => languageText(preferredLanguage))}
        {choice("Offers", consentText)}
        <Row label="Orders" keep={String(pair.keep.metrics.totalOrders)} other={String(pair.other.metrics.totalOrders)} />
        <Row label="Spent" keep={orderMoney(pair.keep.metrics.totalSpendCents)} other={orderMoney(pair.other.metrics.totalSpendCents)} />
        <Row label="Note" keep={keep.notes} other={other.notes} mark={other.notes ? "added" : undefined} />
      </tbody>
    </table>
    <AdminButton kind={phone ? "second" : "quiet"} className="ui-customer-swap" icon={<ArrowRightLeft aria-hidden="true" />} disabled={join.busy} onClick={join.swap}>Keep the other one instead</AdminButton>
    {join.asksPeople && <People join={join} keep={keep} other={other} samePhone={Boolean(other.mobile) && phoneMark === undefined} />}
    <AdminField label="Why do they belong together?" error={join.tried && !join.reason.trim() ? "Write a short reason. It is kept in the audit log." : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={500} value={join.reason} onChange={(event) => join.setReason(event.target.value)} />}</AdminField>
    {join.lost.length > 0 && <Check checked={join.detailsChecked} missing={join.tried} onChange={join.setDetailsChecked}>I checked what differs. The joined profile keeps the {join.lost.join(", ").replace(/, ([^,]*)$/, " and $1")} of {keep.name}.</Check>}
    <AdminNote kind="blocking-warning" text="This cannot be undone." />
  </>;
}

/** A couple keeps both names. One person who is saved twice keeps one (#1175). */
function People({ join: { people, setPeople, tried }, keep, other, samePhone }: { join: Join; keep: CustomerRow; other: CustomerRow; samePhone: boolean }) {
  const id = useId();
  const wrong = tried && !people;
  const choice = (value: "two" | "one", text: string) => <label className="ui-customer-check"><input type="radio" name={id} checked={people === value} onChange={() => setPeople(value)} /><span>{text}</span></label>;
  return (
    <fieldset className="ui-customer-names" aria-describedby={wrong ? `${id}-error` : undefined}>
      <legend>One person or two?</legend>
      {choice("two", `Two people share the ${samePhone ? "number" : "contact details"}. “${other.name}” stays on the profile as “Also orders”.`)}
      {choice("one", keep.secondNames?.length || other.secondNames?.length ? `One person. The name “${other.name}” does not stay.` : `One person. Only the name “${keep.name}” stays.`)}
      {wrong && <p className="ui-field-error" id={`${id}-error`} role="alert"><CircleAlert aria-hidden="true" />Choose one.</p>}
    </fieldset>
  );
}

function Check({ checked, missing, onChange, children }: { checked: boolean; missing: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  const wrong = missing && !checked;
  return <label className="ui-customer-check"><input type="checkbox" checked={checked} aria-invalid={wrong || undefined} onChange={(event) => onChange(event.target.checked)} /><span>{children}{wrong && <strong className="ui-customer-missing" role="alert"> Tick this first.</strong>}</span></label>;
}

export const JoinButton = ({ join, form }: { join: Join; form?: boolean }) => <AdminButton type={form ? "submit" : "button"} kind="main" saving={join.busy} disabled={!join.pair && !join.failure} onClick={form ? undefined : join.submit}>{!join.pair && join.failure ? "Try again" : join.mustCompare ? "Compare again" : "Join profiles"}</AdminButton>;

export function JoinDialog({ join, phone, onClose }: { join: Join; phone: boolean; onClose: () => void }) {
  return (
    <AdminDialog title="Join two profiles" description={join.failure ? undefined : "All orders and reviews move to the profile you keep."} busy={join.busy} onClose={onClose} onSubmit={join.submit} actions={<JoinButton join={join} form />}>
      <div className="ui-customer-join-fields"><JoinFields join={join} phone={phone} /></div>
    </AdminDialog>
  );
}

/** The dialog on its own, for a page that has nothing of the other profile yet. */
export function JoinProfiles({ firstId, secondId, phone, onClose, onJoined }: { firstId: string; secondId: string; phone: boolean; onClose: () => void; onJoined: (kept: JoinedCustomer) => void }) {
  return <JoinDialog join={useJoin(firstId, secondId, onJoined)} phone={phone} onClose={onClose} />;
}

export function KeepBothDialog({ id, otherId, names, onClose, onKept }: { id: string; otherId: string; names: [string, string]; onClose: () => void; onKept: () => void }) {
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CustomerFailure | null>(null);
  async function submit() {
    setTried(true);
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await keepBothCustomers(id, otherId, reason.trim());
      showAdminToast("Both profiles stay");
      window.dispatchEvent(new Event("metsanilo:customers-updated"));
      onKept();
    } catch (error) { setFailure(customerFailure(error, "Not saved.")); setBusy(false); }
  }
  return (
    <AdminDialog title="Keep both profiles?" description={`${names[0]} and ${names[1]} will not be shown as duplicates of each other again.`} busy={busy} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={busy}>Keep both</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <AdminField label="How do you know they are two people?" error={tried && !reason.trim() ? "Write a short reason. It is kept in the audit log." : undefined}>{(control) => <input {...control} autoComplete="off" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}
