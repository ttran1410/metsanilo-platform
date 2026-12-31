"use client";

import { useState } from "react";
import type { PickerPrice } from "@/domain/picker-prices";
import { MAX_TRIP_PLACES, MEETING_PLACE_MAX, tripDetailProblems, tripPriceProblems, type TripDetails } from "@/domain/picking-trip-values";
import { parseEuros } from "../../orders/detail/order-facts";
import { AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { FormDialog, useDialogForm } from "../../seasons/season-dialogs";
import { countAnswers, hasLitres, tripDay, tripEuros, type TripDetail } from "./trip-model";

/** New trip, Change the trip and Change the prices (#1189). A refused save keeps what was typed. */

type Errors = Record<string, string | undefined>;
type Prices = { clean: string; needsCleaning: string };
export type TripForm = Omit<TripDetails, "places"> & { places: string };

const cents = (text: string) => text.trim() === "" ? null : parseEuros(text) ?? undefined;
/** Always with cents, as in Settings: 2,00 beside 2,50. */
const priceText = (value: number | null) => value === null ? "" : (value / 100).toFixed(2).replace(".", ",");

function wrongPrices({ clean, needsCleaning }: Prices): Errors {
  const [cleanCents, needsCleaningCents] = [cents(clean), cents(needsCleaning)];
  return {
    ...(cleanCents === undefined && { cleanCents: "Write a price, such as 2,50." }),
    ...(needsCleaningCents === undefined && { needsCleaningCents: "Write a price, such as 2,00." }),
    ...(cleanCents !== undefined && needsCleaningCents !== undefined && tripPriceProblems({ cleanCents, needsCleaningCents })),
  };
}
const pricesOf = ({ clean, needsCleaning }: Prices) => ({ cleanCents: cents(clean) ?? null, needsCleaningCents: cents(needsCleaning) ?? null });
const detailsOf = (values: TripForm): TripDetails => ({ ...values, places: values.places.trim() === "" ? Number.NaN : Number(values.places) });

const PlacesField = ({ value, error, onChange }: { value: string; error?: string; onChange: (places: string) => void }) =>
  <AdminField label="Places" error={error}>{(control) => <input {...control} type="number" inputMode="numeric" min={1} max={MAX_TRIP_PLACES} value={value} onChange={(event) => onChange(event.target.value)} />}</AdminField>;

function DetailFields({ values, errors, today, onChange }: { values: TripForm; errors: Errors; today: string; onChange: (values: Partial<TripForm>) => void }) {
  return <>
    <div className="ui-season-pair">
      <AdminField label="Day" error={errors.businessDate}>{(control) => <input {...control} type="date" min={today} max="9999-12-31" value={values.businessDate} onChange={(event) => onChange({ businessDate: event.target.value })} />}</AdminField>
      <PlacesField value={values.places} error={errors.places} onChange={(places) => onChange({ places })} />
    </div>
    <div className="ui-season-pair">
      <AdminField label="Starts" error={errors.startTime}>{(control) => <input {...control} type="time" value={values.startTime} onChange={(event) => onChange({ startTime: event.target.value })} />}</AdminField>
      <AdminField label="Ends" error={errors.endTime}>{(control) => <input {...control} type="time" value={values.endTime} onChange={(event) => onChange({ endTime: event.target.value })} />}</AdminField>
    </div>
    <AdminField label="Meeting place" hint="Pickers who come see it." error={errors.meetingPlace}>{(control) => <input {...control} maxLength={MEETING_PLACE_MAX} value={values.meetingPlace} onChange={(event) => onChange({ meetingPlace: event.target.value })} />}</AdminField>
  </>;
}

function PriceFields({ values, errors, onChange }: { values: Prices; errors: Errors; onChange: (values: Partial<Prices>) => void }) {
  return <div className="ui-season-pair">
    <AdminField label="Clean, per litre €" error={errors.cleanCents}>{(control) => <input {...control} inputMode="decimal" value={values.clean} onChange={(event) => onChange({ clean: event.target.value })} />}</AdminField>
    <AdminField label="Needs cleaning, per litre €" optional hint={values.needsCleaning.trim() === "" ? "Empty: you buy only clean ones." : undefined} error={errors.needsCleaningCents}>{(control) => <input {...control} inputMode="decimal" value={values.needsCleaning} onChange={(event) => onChange({ needsCleaning: event.target.value })} />}</AdminField>
  </div>;
}

/** A new trip starts with the usual prices of its berry, and the meeting place of the latest trip. */
export function NewTripDialog({ berries, meetingPlace, today, onClose, onSave }: { berries: PickerPrice[]; meetingPlace: string; today: string; onClose: () => void; onSave: (input: TripDetails & { productId: string; cleanCents: number | null; needsCleaningCents: number | null; idempotencyKey: string }) => Promise<void> }) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState<TripForm & Prices & { productId: string }>(() => withUsualPrices(berries[0], { productId: berries[0]?.productId ?? "", businessDate: "", startTime: "09:00", endTime: "13:00", meetingPlace, places: "", clean: "", needsCleaning: "" }));
  const wrong = () => ({ ...(!values.productId && { productId: "Choose a berry." }), ...tripDetailProblems(detailsOf(values), today), ...wrongPrices(values) });
  const form = useDialogForm(wrong, () => onSave({ productId: values.productId, ...detailsOf(values), ...pricesOf(values), idempotencyKey }));
  const change = (next: Partial<typeof values>) => { setValues((current) => ({ ...current, ...next })); form.typed(...Object.keys(next).map((name) => name === "clean" ? "cleanCents" : name === "needsCleaning" ? "needsCleaningCents" : name)); };
  return <FormDialog title="New trip" description="Pickers in the team see it on their own page." form={form} submitLabel="Create trip" onClose={onClose}>
    <AdminField label="Berry" error={form.errors.productId}>{(control) => <AdminSelect {...control} value={values.productId} onChange={(event) => {
      const berry = berries.find(({ productId }) => productId === event.target.value);
      setValues((current) => withUsualPrices(berry, { ...current, productId: event.target.value }));
    }}>{berries.map((berry) => <option key={berry.productId} value={berry.productId}>{berry.nameEn}</option>)}</AdminSelect>}</AdminField>
    <DetailFields values={values} errors={form.errors} today={today} onChange={change} />
    <PriceFields values={values} errors={form.errors} onChange={change} />
    <p className="ui-field-hint">{berries.find(({ productId }) => productId === values.productId)?.cleanCents === null ? "This berry has no usual price yet. You can set one in Settings, Picker prices." : "The usual prices are filled in. Changing them here changes only this trip."}</p>
  </FormDialog>;
}

function withUsualPrices<T extends Prices>(berry: PickerPrice | undefined, values: T): T {
  return { ...values, clean: priceText(berry?.cleanCents ?? null), needsCleaning: priceText(berry?.needsCleaningCents ?? null) };
}

const people = (count: number) => count === 1 ? "1 person has" : `${count} people have`;

/** Another day, time or place asks everybody who said yes again. Fewer places than are taken is refused. */
export function ChangeTripDialog({ trip, onClose, onLoadLatest, onSave }: { trip: TripDetail; onClose: () => void; onLoadLatest: () => Promise<void>; onSave: (input: TripDetails) => Promise<void> }) {
  const [values, setValues] = useState<TripForm>({ businessDate: trip.businessDate, startTime: trip.startTime, endTime: trip.endTime, meetingPlace: trip.meetingPlace, places: String(trip.places) });
  const locked = hasLitres(trip);
  const details = locked ? { businessDate: trip.businessDate, startTime: trip.startTime, endTime: trip.endTime, meetingPlace: trip.meetingPlace, places: detailsOf(values).places } : detailsOf(values);
  const form = useDialogForm(() => tripDetailProblems(details, trip.today), () => onSave(details));
  const { coming } = countAnswers(trip.people);
  return <FormDialog title="Change the trip" description={`${trip.berry}, ${tripDay(trip.businessDate)}`} form={form} submitLabel="Save trip" onClose={onClose} onLoadLatest={onLoadLatest}>
    {locked
      ? <><PlacesField value={values.places} error={form.errors.places} onChange={(places) => { setValues((current) => ({ ...current, places })); form.typed("places"); }} />
        <p className="ui-field-hint">Litres are recorded on this trip, so only its places can change.</p></>
      : <DetailFields values={values} errors={form.errors} today={trip.today} onChange={(next) => { setValues((current) => ({ ...current, ...next })); form.typed(...Object.keys(next)); }} />}
    {coming > 0 && !locked && <AdminNote kind="blocking-warning" text={`${people(coming)} said yes. If you change the day, time or place, they are asked again. Their places are kept. They see the old and the new on their own page.`} />}
  </FormDialog>;
}

/** The prices of this trip only. A lower price asks everybody who said yes again. */
export function TripPricesDialog({ trip, onClose, onLoadLatest, onSave }: { trip: TripDetail; onClose: () => void; onLoadLatest: () => Promise<void>; onSave: (input: { cleanCents: number | null; needsCleaningCents: number | null }) => Promise<void> }) {
  const [values, setValues] = useState<Prices>({ clean: priceText(trip.cleanCents), needsCleaning: priceText(trip.needsCleaningCents) });
  const form = useDialogForm(() => wrongPrices(values), () => onSave(pricesOf(values)));
  const { coming } = countAnswers(trip.people);
  const { cleanCents, needsCleaningCents } = trip.usual;
  return <FormDialog title="Change the prices" description={`${trip.berry}, ${tripDay(trip.businessDate)}. Only this trip changes.`} form={form} submitLabel="Save prices" onClose={onClose} onLoadLatest={onLoadLatest}>
    <PriceFields values={values} errors={form.errors} onChange={(next) => { setValues((current) => ({ ...current, ...next })); form.typed(...Object.keys(next).map((name) => name === "clean" ? "cleanCents" : "needsCleaningCents")); }} />
    {cleanCents !== null && <p className="ui-field-hint">Usually {tripEuros(cleanCents)}{needsCleaningCents === null ? ", clean only" : ` and ${tripEuros(needsCleaningCents)}`}.</p>}
    {coming > 0 && <AdminNote kind="blocking-warning" text={`${people(coming)} said yes. A lower price asks them again. Their places are kept. They see the old and the new on their own page.`} />}
  </FormDialog>;
}
