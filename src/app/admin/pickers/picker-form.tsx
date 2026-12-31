"use client";

import { useRef, useState, type ComponentProps } from "react";
import { CircleAlert } from "lucide-react";
import type { Picker, PickerDetails } from "@/domain/pickers";
import { PICKER_EXPERIENCES } from "@/domain/picker-values";
import { readPhone, type PhoneProblem } from "@/domain/phone-number";
import { PhoneField } from "../../phone-field";
import { phoneProblemText } from "../../phone-text";
import { AdminDialog } from "../presentation";
import { AdminRequestError } from "../shared/admin-response";
import { shopCountry } from "../shared/shop-location";
import { AdminButton, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { addPicker, loadPicker, pickerFailure, savePicker, type PickerFailure } from "./picker-requests";
import { EXPERIENCE } from "./picker-presentation";
import { CAN_COME_OPTIONS } from "./url-state";

type Draft = { name: string; mobile: string; town: string; weekdays: boolean; evenings: boolean; weekends: boolean; car: "" | "yes" | "no"; experience: "" | PickerDetails["experience"]; adult: boolean };
type Errors = Partial<Record<"name" | "mobile" | "town" | "car" | "experience" | "times" | "adult", string>>;
const TIMES = ["weekdays", "evenings", "weekends"] as const;

const draftOf = (picker?: Picker): Draft => ({
  name: picker?.name ?? "", mobile: picker?.mobile ?? "", town: picker?.town ?? "",
  weekdays: picker?.weekdays ?? false, evenings: picker?.evenings ?? false, weekends: picker?.weekends ?? false,
  car: picker ? picker.hasCar ? "yes" : "no" : "", experience: picker?.experience ?? "", adult: false,
});

/** A number that was not changed here is not checked again. */
function wrong(draft: Draft, saved?: Picker): Errors {
  const phoneProblem = saved && draft.mobile === saved.mobile ? undefined : draft.mobile.trim() ? readPhone(draft.mobile, shopCountry()).problem : "missing";
  return {
    ...(draft.name.trim().length < 2 && { name: "Write the name." }),
    ...(phoneProblem && { mobile: phoneProblem === "missing" ? "Write the phone number." : phoneProblemText.en[phoneProblem] }),
    ...(draft.town.trim().length < 2 && { town: "Write the town." }),
    ...(!draft.car && { car: "Choose one." }),
    ...(!draft.experience && { experience: "Choose one." }),
    ...(!draft.weekdays && !draft.evenings && !draft.weekends && { times: "Choose at least one." }),
    ...(!saved && !draft.adult && { adult: "A picker must be 18 or over and live in Finland." }),
  };
}

/** New picker, for somebody who called, or Edit details. */
export function PickerForm({ picker, onClose, onSaved, onOpen }: { picker?: Picker; onClose: () => void; onSaved: (saved: Picker) => void; /** Opens the picker who has the number already. */ onOpen: (id: string) => void }) {
  // The picker as it was read, to know what was changed here.
  const [base, setBase] = useState(picker);
  const [draft, setDraft] = useState(() => draftOf(picker));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<PickerFailure | null>(null);
  const [saving, setSaving] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const saved = draftOf(base);
  const unsaved = (Object.keys(draft) as Array<keyof Draft>).some((field) => draft[field] !== saved[field]);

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
    const details: PickerDetails = { name: draft.name.trim(), mobile: draft.mobile, town: draft.town.trim(), weekdays: draft.weekdays, evenings: draft.evenings, weekends: draft.weekends, hasCar: draft.car === "yes", experience: draft.experience as PickerDetails["experience"] };
    try {
      onSaved(base ? await savePicker(base, details) : await addPicker({ ...details, confirmedAdultInFinland: draft.adult }));
      return;
    } catch (error) {
      const refused = pickerFailure(error, base ? "Not saved." : "Picker not added.");
      const latest = base && refused.code === "STALE_VERSION" ? await loadPicker(base.id).catch(() => null) : null;
      if (latest) {
        // What was not changed here follows the other person's change.
        const [before, now] = [draftOf(base), draftOf(latest)];
        setDraft((old) => Object.fromEntries(Object.entries(old).map(([field, value]) => [field, value === before[field as keyof Draft] ? now[field as keyof Draft] : value])) as Draft);
        setBase(latest);
        setFailure({ title: "Not saved yet.", text: `${refused.changed ?? "Somebody else changed this picker."} The change is shown now, and yours are kept. Check them and save again.` });
      } else {
        const phoneProblem = error instanceof AdminRequestError ? phoneProblemText.en[error.fieldErrors?.mobile as PhoneProblem] : undefined;
        if (phoneProblem) setErrors({ mobile: phoneProblem });
        else setFailure(refused);
      }
    }
    setSaving(false);
  }

  const text = (field: "name" | "town", label: string, input: ComponentProps<"input">) =>
    <AdminField label={label} error={errors[field]}>{(control) => <input autoComplete="off" {...input} {...control} value={draft[field]} onChange={(event) => set({ [field]: event.target.value })} />}</AdminField>;
  return (
    <AdminDialog title={picker ? "Edit details" : "New picker"} description={picker ? "Trips and berries stay as they are." : "For somebody who calls or asks you in person."} busy={saving} unsaved={unsaved} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={saving}>{picker ? "Save" : "Add picker"}</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} action={failure.pickerId ? <AdminButton size="small" onClick={() => onOpen(failure.pickerId!)}>Open picker</AdminButton> : undefined} />}
      <div ref={fields} className="ui-customer-form">
        {text("name", "Name", { maxLength: 120 })}
        <AdminField label="Phone" error={errors.mobile}>{(control) => <PhoneField {...control} home={shopCountry()} autoComplete="off" maxLength={40} value={draft.mobile} onChange={(mobile) => set({ mobile })} />}</AdminField>
        {text("town", "Town", { maxLength: 120 })}
        <AdminField label="Has a car" error={errors.car}>{(control) => <AdminSelect {...control} value={draft.car} onChange={(event) => set({ car: event.target.value as Draft["car"] })}><option value="">Not chosen</option><option value="yes">Yes</option><option value="no">No</option></AdminSelect>}</AdminField>
        <AdminField label="Has picked before" error={errors.experience}>{(control) => <AdminSelect {...control} value={draft.experience} onChange={(event) => set({ experience: event.target.value as Draft["experience"] })}><option value="">Not chosen</option>{PICKER_EXPERIENCES.map((experience) => <option key={experience} value={experience}>{EXPERIENCE[experience]}</option>)}</AdminSelect>}</AdminField>
        <fieldset className="ui-picker-times" aria-describedby={errors.times ? "picker-times-error" : undefined}>
          <legend className="ui-field-label">Can come</legend>
          <div>{TIMES.map((time) => <label key={time} className="ui-customer-check"><input type="checkbox" aria-invalid={errors.times ? true : undefined} checked={draft[time]} onChange={(event) => set({ [time]: event.target.checked })} /><span>{CAN_COME_OPTIONS.find(({ value }) => value === time)!.label}</span></label>)}</div>
          {errors.times && <p className="ui-field-error" id="picker-times-error" role="alert"><CircleAlert aria-hidden="true" />{errors.times}</p>}
        </fieldset>
        {!picker && <div className="ui-picker-adult">
          <label className="ui-customer-check"><input type="checkbox" aria-invalid={errors.adult ? true : undefined} aria-describedby={errors.adult ? "picker-adult-error" : undefined} checked={draft.adult} onChange={(event) => set({ adult: event.target.checked })} /><span>The person is 18 or over and lives in Finland</span></label>
          {errors.adult && <p className="ui-field-error" id="picker-adult-error" role="alert"><CircleAlert aria-hidden="true" />{errors.adult}</p>}
        </div>}
      </div>
    </AdminDialog>
  );
}
