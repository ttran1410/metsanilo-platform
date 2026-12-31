"use client";

import { useRef, useState, type ComponentProps } from "react";
import { normalizeMobile } from "@/domain/order-input";
import { readPhone, type PhoneProblem } from "@/domain/phone-number";
import { hasFiveDigitPostcodes } from "@/domain/postcode";
import { PhoneField } from "../../phone-field";
import { phoneProblemText } from "../../phone-text";
import { AdminDialog } from "../presentation";
import { AdminRequestError } from "../shared/admin-response";
import { shopCountry } from "../shared/shop-location";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { createCustomer, customerFailure, loadCustomer, saveCustomer, type CustomerFailure } from "./customer-requests";
import { mergedSecondNames, SecondNamesField, secondNameErrors } from "./second-names-field";
import type { CustomerRow } from "./types/customer-row";

type Draft = { name: string; secondNames: string[]; mobile: string; email: string; facebookProfile: string; streetAddress: string; postalCode: string; city: string; method: "" | "PICKUP" | "DELIVERY"; language: "" | "fi" | "en"; notes: string; consent: boolean };
type TextField = Exclude<keyof Draft, "secondNames" | "method" | "language" | "consent">;
type Errors = Partial<Record<TextField, string>> & { secondNames?: Record<number, string> };

const draftOf = (customer?: CustomerRow): Draft => ({
  name: customer?.name ?? "", secondNames: customer?.secondNames ?? [], mobile: customer?.mobile ?? "", email: customer?.email ?? "", facebookProfile: customer?.facebookProfile ?? "",
  streetAddress: customer?.streetAddress ?? "", postalCode: customer?.postalCode ?? "", city: customer?.city ?? "",
  method: customer?.preferredFulfillmentMethod ?? "", language: customer?.preferredLanguage ?? "", notes: customer?.notes ?? "", consent: customer?.marketingConsent ?? false,
});
/** Without the lines nobody wrote a name in. */
const written = (names: string[]) => names.map((name) => name.trim()).filter(Boolean);
const isSame = (one: Draft[keyof Draft], other: Draft[keyof Draft]) => JSON.stringify(one) === JSON.stringify(other);
const orNull = (text: string) => text.trim() || null;

/** A customer whose number moved to its new owner may have none, and can still be changed. */
const needsContact = (saved?: CustomerRow) => !saved || Boolean(saved.mobile || saved.email || saved.facebookProfile);

/** A number that was not changed here is not checked, so an old wrong one does not stop other changes. */
function wrong(draft: Draft, saved?: CustomerRow): Errors {
  const phoneProblem = draft.mobile === draftOf(saved).mobile ? undefined : readPhone(draft.mobile, shopCountry()).problem;
  const secondNames = secondNameErrors(draft.secondNames, draft.name);
  return {
    ...(Object.keys(secondNames).length > 0 && { secondNames }),
    ...(draft.name.trim().length < 2 && { name: "Write a name." }),
    ...(draft.email.trim() && !/^\S+@\S+\.\S+$/.test(draft.email.trim()) && { email: "Write a whole address, such as name@example.com." }),
    ...(draft.mobile.trim() ? phoneProblem && { mobile: phoneProblemText.en[phoneProblem] } : needsContact(saved) && !draft.email.trim() && !draft.facebookProfile.trim() && { mobile: "Write a phone number, an email or a Facebook profile." }),
  };
}

/** A new customer, or the details of one. */
export function CustomerForm({ customer, canWriteConsent, onClose, onSaved }: { customer?: CustomerRow; canWriteConsent: boolean; onClose: () => void; onSaved: (saved: CustomerRow) => void }) {
  // The profile as it was read, to know what was changed here.
  const [base, setBase] = useState(customer);
  const [draft, setDraft] = useState(() => draftOf(customer));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<(CustomerFailure & { existingId?: string }) | null>(null);
  const [saving, setSaving] = useState(false);
  const fields = useRef<HTMLDivElement>(null);

  // The dialog compares only the fields it shows, and a removed name has none.
  const saved = draftOf(base);
  const unsaved = !isSame(written(draft.secondNames), saved.secondNames) || (Object.keys(draft) as Array<keyof Draft>).some((field) => field !== "secondNames" && draft[field] !== saved[field]);

  function set(values: Partial<Draft>) {
    const next = { ...draft, ...values };
    setDraft(next);
    // A corrected field loses its message at once.
    if (Object.keys(errors).length > 0) setErrors(wrong(next, base));
  }

  async function submit() {
    const found = wrong(draft, base);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setTimeout(() => fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true);
    setFailure(null);
    const values = {
      name: draft.name.trim(), ...(base && !isSame(written(draft.secondNames), saved.secondNames) && { secondNames: written(draft.secondNames) }), ...((!base || draft.mobile !== draftOf(base).mobile) && { mobile: normalizeMobile(draft.mobile, shopCountry()) }), email: orNull(draft.email), facebookProfile: orNull(draft.facebookProfile),
      streetAddress: orNull(draft.streetAddress), postalCode: orNull(draft.postalCode), city: orNull(draft.city),
      preferredFulfillmentMethod: draft.method || null, preferredLanguage: draft.language || null, notes: orNull(draft.notes),
      ...(canWriteConsent && draft.consent !== (base?.marketingConsent ?? false) && { marketingConsent: draft.consent }),
    };
    try {
      onSaved(base ? await saveCustomer(base, values) : await createCustomer(values));
      return;
    } catch (error) {
      const refused = customerFailure(error, base ? "Not saved." : "Customer not added.");
      const latest = base && (refused.code === "STALE_VERSION" || refused.code === "STALE_CONSENT") ? await loadCustomer(base.id).catch(() => null) : null;
      if (latest) {
        // What was not changed here follows the other person's change.
        const [before, now] = [draftOf(base), draftOf(latest.customer)];
        setDraft((old) => ({
          ...Object.fromEntries(Object.entries(old).map(([field, value]) => [field, isSame(value, before[field as keyof Draft]) ? now[field as keyof Draft] : value])) as Draft,
          secondNames: mergedSecondNames(before.secondNames, written(old.secondNames), now.secondNames),
        }));
        setBase(latest.customer);
        setFailure({ title: "Not saved yet.", text: `${refused.changed ?? "Somebody else changed this profile."} Their changes are shown now, and yours are kept. Check them and save again.` });
      } else {
        const { detail, fieldErrors } = error instanceof AdminRequestError ? error : {};
        const existingId = (detail as { customerId?: unknown } | undefined)?.customerId;
        const phoneProblem = phoneProblemText.en[fieldErrors?.mobile as PhoneProblem];
        if (phoneProblem) setErrors({ mobile: phoneProblem });
        else setFailure({ ...refused, ...(refused.code === "CUSTOMER_ALREADY_EXISTS" && { text: "A customer with these contact details is already here." }), ...(refused.code === "CUSTOMER_IDENTITY_AMBIGUOUS" && { text: "The phone, email or Facebook profile belongs to another customer." }), ...(typeof existingId === "string" && { existingId }) });
      }
    }
    setSaving(false);
  }

  const text = (field: TextField, label: string, input: ComponentProps<"input"> = {}, { optional = true }: { optional?: boolean } = {}) =>
    <AdminField label={label} optional={optional} error={errors[field]}>{(control) => <input autoComplete="off" {...input} {...control} value={draft[field]} onChange={(event) => set({ [field]: event.target.value })} />}</AdminField>;
  return (
    <AdminDialog title={customer ? "Edit profile" : "New customer"} description={customer ? "Orders keep the details they were made with." : undefined} busy={saving} unsaved={unsaved} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>{customer ? "Save" : "Add customer"}</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} action={failure.existingId ? <AdminButtonLink size="small" href={`/admin/customers/${failure.existingId}`}>Open profile</AdminButtonLink> : undefined} />}
      <div ref={fields} className="ui-customer-form">
        {text("name", "Name", { maxLength: 120 }, { optional: false })}
        {base && <SecondNamesField names={draft.secondNames} errors={errors.secondNames} onChange={(secondNames) => set({ secondNames })} />}
        <AdminField label="Phone" help="One way to reach the customer is enough: a phone number, an email or a Facebook profile." error={errors.mobile}>{(control) => <PhoneField {...control} home={shopCountry()} autoComplete="off" maxLength={40} value={draft.mobile} onChange={(mobile) => set({ mobile })} />}</AdminField>
        {text("email", "Email", { type: "email" })}
        {text("facebookProfile", "Facebook profile", { maxLength: 255 })}
        {text("streetAddress", "Street address", { maxLength: 200 })}
        <div className="ui-customer-form-pair">{text("postalCode", "Postal code", { maxLength: 20, inputMode: hasFiveDigitPostcodes(shopCountry()) ? "numeric" : undefined })}{text("city", "City", { maxLength: 120 })}</div>
        <AdminField label="Usual handover" optional>{(control) => <AdminSelect {...control} value={draft.method} onChange={(event) => set({ method: event.target.value as Draft["method"] })}><option value="">Not chosen</option><option value="PICKUP">Pickup</option><option value="DELIVERY">Delivery</option></AdminSelect>}</AdminField>
        <AdminField label="Language" optional>{(control) => <AdminSelect {...control} value={draft.language} onChange={(event) => set({ language: event.target.value as Draft["language"] })}><option value="">Not chosen</option><option value="fi">Finnish</option><option value="en">English</option></AdminSelect>}</AdminField>
        <AdminField label="Note" optional>{(control) => <textarea {...control} rows={3} maxLength={2000} value={draft.notes} onChange={(event) => set({ notes: event.target.value })} />}</AdminField>
        {canWriteConsent && <label className="ui-customer-check"><input type="checkbox" checked={draft.consent} onChange={(event) => set({ consent: event.target.checked })} /><span>The customer agreed to get offers by text message or WhatsApp</span></label>}
      </div>
    </AdminDialog>
  );
}
