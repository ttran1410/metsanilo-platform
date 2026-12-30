"use client";

import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { AdminRequestError } from "../shared/admin-response";
import { AdminButton, AdminField, AdminSelect } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import type { Place, Source } from "./settings-model";
import { addRecord } from "./settings-requests";
import { PLACE_KINDS } from "./settings-sections";

type AddProps<Row> = { onClose: () => void; onAdded: (row: Row) => void; /** No answer came, so the list says whether it is there. */ onUnknown: (error: unknown) => void };

function AddDialog<Row>({ part, title, description, button, values, onClose, onAdded, onUnknown, children }: AddProps<Row> & { part: "places" | "sources"; title: string; description?: string; button: string; values: unknown; children: (errors: Record<string, string>) => ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<{ text: string; supportId?: string } | null>(null);
  async function submit() {
    setBusy(true);
    setErrors({});
    setFailure(null);
    try {
      onAdded(await addRecord<Row>(part, values));
    } catch (error) {
      if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return onUnknown(error);
      if (error.fieldErrors) setErrors(error.fieldErrors); else setFailure({ text: error.message, supportId: error.correlationId });
      setBusy(false);
    }
  }
  return <AdminDialog title={title} description={description} busy={busy} onClose={onClose} onSubmit={() => void submit()} actions={<AdminButton type="submit" kind="main" saving={busy}>{button}</AdminButton>}>
    {children(errors)}
    {failure && <AdminNote kind="blocking-error" title="Not added." {...failure} />}
  </AdminDialog>;
}

const Text = ({ label, help, optional, error, value, onType, ...input }: { label: string; help?: string; optional?: boolean; error?: string; value: string; onType: (value: string) => void } & InputHTMLAttributes<HTMLInputElement>) => <AdminField label={label} help={help} optional={optional} error={error}>{(control) => <input autoComplete="off" {...input} {...control} value={value} onChange={(event) => onType(event.target.value)} />}</AdminField>;

export function AddPlaceDialog(props: AddProps<Place>) {
  const [place, setPlace] = useState({ type: "PICKUP" as Place["type"], nameFi: "", nameEn: "", address: "", instructionsFi: "", instructionsEn: "", isDefault: false });
  const set = (values: Partial<typeof place>) => setPlace((old) => ({ ...old, ...values }));
  return <AddDialog {...props} part="places" title="Add a place" button="Add place" values={place}>{(errors) => <>
    <AdminField label="Kind">{(control) => <AdminSelect {...control} value={place.type} onChange={(event) => set({ type: event.target.value as Place["type"] })}>{Object.entries(PLACE_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
    <Text label="Name in Finnish" value={place.nameFi} error={errors.nameFi} onType={(nameFi) => set({ nameFi })} />
    <Text label="Name in English" value={place.nameEn} error={errors.nameEn} onType={(nameEn) => set({ nameEn })} />
    <Text label="Address" value={place.address} error={errors.address} onType={(address) => set({ address })} />
    <Text label="Finnish directions" optional value={place.instructionsFi} error={errors.instructionsFi} onType={(instructionsFi) => set({ instructionsFi })} />
    <Text label="English directions" optional value={place.instructionsEn} error={errors.instructionsEn} onType={(instructionsEn) => set({ instructionsEn })} />
    <label className="ui-settings-check"><input type="checkbox" checked={place.isDefault} onChange={(event) => set({ isDefault: event.target.checked })} /><span>{place.type === "PICKUP" ? "The place customers see" : "The place deliveries start from"}</span></label>
  </>}</AddDialog>;
}

export function AddSourceDialog({ sortOrder, ...props }: AddProps<Source> & { sortOrder: number }) {
  const [source, setSource] = useState({ labelFi: "", labelEn: "", key: "" });
  const set = (values: Partial<typeof source>) => setSource((old) => ({ ...old, ...values }));
  return <AddDialog {...props} part="sources" title="Add an order source" description="A way that orders reach you." button="Add source" values={{ ...source, sortOrder }}>{(errors) => <>
    <Text label="Name in Finnish" value={source.labelFi} error={errors.labelFi} onType={(labelFi) => set({ labelFi })} />
    <Text label="Name in English" value={source.labelEn} error={errors.labelEn} onType={(labelEn) => set({ labelEn })} />
    <Text label="Code" help="Orders keep this code. Capital letters, digits and _." placeholder="INSTAGRAM" value={source.key} error={errors.key} onType={(key) => set({ key: key.toUpperCase() })} />
  </>}</AddDialog>;
}
