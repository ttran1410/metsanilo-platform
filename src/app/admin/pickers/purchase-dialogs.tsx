"use client";

import { useState } from "react";
import { CircleAlert, Info } from "lucide-react";
import { PICKER_PAYMENT_METHODS, purchaseCents, purchaseProblems, type PickerPaymentMethod, type PurchaseLitres, type PurchasePrices } from "@/domain/berry-purchase-values";
import type { BerryPurchase, getPurchaseForm } from "@/domain/berry-purchases";
import { PAYMENT_METHOD_NAMES } from "@/domain/payment-method-names";
import { formatEuros } from "@/lib/format";
import { parseLitres } from "../availability/day-model";
import { orderLitres, orderMoney } from "../orders/list/order-presentation";
import { Check, FormDialog, useDialogForm } from "../seasons/season-dialogs";
import type { FormFailure } from "../seasons/season-model";
import { adminRequest, AdminRequestError } from "../shared/admin-response";
import { AdminField, AdminSegmented, AdminSelect } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialogSum } from "../ui/primitives";
import { tripDay, tripDetailPath, type TripDetail, type TripPerson } from "./trips/trip-model";
import "../seasons/seasons.css";
import "./purchases.css";

/** Record litres, Buy berries without a trip, Mark as paid and Cancel this record (#1191). A refused save keeps what was typed. */

export type PurchaseForm = Awaited<ReturnType<typeof getPurchaseForm>>;
type Errors = Record<string, string | undefined>;
type SavedPurchase = { id: string; number: string };

const PURCHASES_PATH = "/api/admin/berry-purchases";
export const TO_PAY_PATH = "/admin/pickers/to-pay";
export const purchaseUrl = (id: string) => `${TO_PAY_PATH}?open=${encodeURIComponent(id)}`;
export const PURCHASE_FORM_PATH = `${PURCHASES_PATH}/form`;
export const purchasePath = (id: string) => `${PURCHASES_PATH}/${encodeURIComponent(id)}`;
const send = <Answer,>(path: string, method: "POST" | "PATCH", body: object) => adminRequest<Answer>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, "It could not be saved");

/** `unknown` says what to do when no answer came, because the change may be saved. */
const readFailure = (unknown: string, stale: string) => (error: unknown): FormFailure => {
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", message: unknown, stale: false, changed: "", fields: {} };
  // Every other conflict is also somebody else's change, such as a record already paid. A form that did save says so itself.
  return { message: error.code === "STALE_VERSION" ? stale : error.message, stale: error.status === 409 && error.code !== "IDEMPOTENCY_CONFLICT", changed: "", fields: error.fieldErrors ?? {} };
};
const litresFailure = readFailure("It is not known if the litres were saved. Save again. They are never saved twice.", "The price changed. Load the latest version, check the new sum, then save again.");
const changeFailure = readFailure("It is not known if the change was saved. Try again. It is never saved twice.", "Somebody changed this record. Load the latest version and look at it again.");

export const litresWords = ({ cleanMl, needsCleaningMl }: PurchaseLitres) => [
  ...(cleanMl ? [`${orderLitres(cleanMl)} clean`] : []),
  ...(needsCleaningMl ? [`${orderLitres(needsCleaningMl)} ${needsCleaningMl === 1000 ? "needs" : "need"} cleaning`] : []),
].join(", ");

type LitresText = { clean: string; needsCleaning: string; passed: boolean; payment: "later" | "now"; method: PickerPaymentMethod };
const NOTHING: LitresText = { clean: "", needsCleaning: "", passed: false, payment: "later", method: "MOBILEPAY" };
const mlOf = (text: string) => text.trim() === "" ? 0 : parseLitres(text) ?? Number.NaN;
const litresOf = (values: LitresText, prices: PurchasePrices): PurchaseLitres => ({ cleanMl: mlOf(values.clean), needsCleaningMl: prices.needsCleaningPriceCents === null ? 0 : mlOf(values.needsCleaning) });
const wrongLitres = (values: LitresText, prices: PurchasePrices): Errors => purchaseProblems({ ...litresOf(values, prices), qualityPassed: values.passed }, prices);
const commandOf = (values: LitresText, prices: PurchasePrices, idempotencyKey: string) => ({ ...litresOf(values, prices), qualityPassed: values.passed, ...(values.payment === "now" && { paidMethod: values.method }), idempotencyKey });
const FIELD_OF: Partial<Record<keyof LitresText, string>> = { clean: "cleanMl", needsCleaning: "needsCleaningMl", passed: "qualityPassed" };

/** After cash the number goes on the receipt that the picker signs, so the toast also opens the record, which shows it. */
function sayPaid(cents: number, method: PickerPaymentMethod, { id, number }: SavedPurchase) {
  if (method !== "CASH") return showAdminToast(`${orderMoney(cents)} marked as paid with ${PAYMENT_METHOD_NAMES[method]}`);
  showAdminToast(`${orderMoney(cents)} paid in cash. Write ${number} on the receipt.`, { label: "Open the record", href: purchaseUrl(id) });
}
function saySaved(values: LitresText, prices: PurchasePrices, name: string, saved: SavedPurchase) {
  const litres = litresOf(values, prices);
  if (values.payment === "now") sayPaid(purchaseCents(litres, prices), values.method, saved);
  else showAdminToast(`${orderLitres(litres.cleanMl + litres.needsCleaningMl)} saved for ${name}`);
}

function MethodField({ value, onChange }: { value: PickerPaymentMethod; onChange: (method: PickerPaymentMethod) => void }) {
  return <div className="ui-field">
    <span className="ui-field-label" aria-hidden="true">Paid with</span>
    <AdminSegmented label="Paid with" value={value} options={PICKER_PAYMENT_METHODS.map((method) => ({ value: method, label: PAYMENT_METHOD_NAMES[method] }))} onChange={onChange} />
    {value === "CASH" && <p className="ui-field-hint">Ask the picker to sign a receipt. Write the number of this record on it.</p>}
  </div>;
}

/** The quality check, the sum, the litres of each level and the payment: the same on a trip and without one. */
function LitresFields({ values, prices, levels, usual = false, canPay, errors, onChange }: { values: LitresText; prices: PurchasePrices; levels: { clean: string; needsCleaning: string }; /** The prices are the usual ones, not a trip's. */ usual?: boolean; canPay: boolean; errors: Errors; onChange: (values: Partial<LitresText>) => void }) {
  const cents = purchaseCents(litresOf(values, prices), prices);
  const hint = (price: number, level: string) => `${formatEuros(price, "fi")} per litre${usual ? ", your usual price" : ""}. ${level}`;
  return <>
    <fieldset className="ui-purchase-check" data-invalid={errors.qualityPassed ? "" : undefined} tabIndex={errors.qualityPassed ? -1 : undefined}>
      <legend>Quality check</legend>
      <Check checked={values.passed} onChange={(passed) => onChange({ passed })}>We looked at the berries together, and they pass</Check>
      <p className="ui-field-hint">Spoiled, crushed or wet berries do not pass. Leave them out of the litres.</p>
      {errors.qualityPassed && <p className="ui-field-error" role="alert"><CircleAlert aria-hidden="true" />{errors.qualityPassed}</p>}
    </fieldset>
    <AdminDialogSum label="You pay">{cents > 0 ? orderMoney(cents) : <><span aria-hidden="true">–</span><span className="sr-only">Nothing yet</span></>}</AdminDialogSum>
    <div className="ui-season-pair">
      <AdminField label="Clean, litres" hint={hint(prices.cleanPriceCents, levels.clean)} error={errors.cleanMl}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={values.clean} onChange={(event) => onChange({ clean: event.target.value })} />}</AdminField>
      {prices.needsCleaningPriceCents === null
        ? <p className="ui-field-hint ui-purchase-clean-only">{usual ? "You buy this berry only clean." : "This trip buys only clean berries."}</p>
        : <AdminField label="Needs cleaning, litres" hint={hint(prices.needsCleaningPriceCents, levels.needsCleaning)} error={errors.needsCleaningMl}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={values.needsCleaning} onChange={(event) => onChange({ needsCleaning: event.target.value })} />}</AdminField>}
    </div>
    {canPay && <>
      <div className="ui-field"><span className="ui-field-label" aria-hidden="true">Payment</span><AdminSegmented label="Payment" value={values.payment} options={[{ value: "later", label: "Pay later" }, { value: "now", label: "Paid now" }]} onChange={(payment) => onChange({ payment })} /></div>
      {values.payment === "now" && <MethodField value={values.method} onChange={(method) => onChange({ method })} />}
    </>}
  </>;
}

/** Litres of one person on a trip. The price is the trip's own. */
export function TripPurchaseDialog({ trip, person, canPay, onClose, onLoadLatest, onSaved }: { trip: TripDetail; person: TripPerson; canPay: boolean; onClose: () => void; onLoadLatest: () => Promise<void>; onSaved: () => void }) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState(NOTHING);
  const prices = { cleanPriceCents: trip.cleanCents, needsCleaningPriceCents: trip.needsCleaningCents };
  const form = useDialogForm(() => wrongLitres(values, prices), async () => {
    const saved = await send<SavedPurchase>(`${tripDetailPath(trip.id)}/purchases`, "POST", { pickerId: person.pickerId, ...commandOf(values, prices, idempotencyKey), expectedVersion: trip.version });
    saySaved(values, prices, person.name, saved);
    onSaved();
  }, litresFailure);
  return <FormDialog title="Record litres" description={`${person.name}, ${trip.berry.toLowerCase()}, ${tripDay(trip.businessDate)}`} form={form} submitLabel="Save litres" onClose={onClose} onLoadLatest={onLoadLatest}>
    <LitresFields values={values} prices={prices} levels={trip.levels} canPay={canPay} errors={form.errors} onChange={(next) => { setValues((current) => ({ ...current, ...next })); form.typed(...Object.keys(next).map((name) => FIELD_OF[name as keyof LitresText] ?? name)); }} />
  </FormDialog>;
}

/** Berries somebody in the team picked alone, at the usual price. */
export function NewPurchaseDialog({ form: { team, berries, levels, today, firstDay }, onClose, onLoadLatest, onSaved }: { form: PurchaseForm; onClose: () => void; onLoadLatest: () => Promise<void>; onSaved: () => void }) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState({ ...NOTHING, pickerId: "", productId: berries[0]?.productId ?? "", businessDate: today });
  const berry = berries.find(({ productId }) => productId === values.productId);
  const picker = team.find(({ id }) => id === values.pickerId);
  const prices: PurchasePrices = berry ?? { cleanPriceCents: 0, needsCleaningPriceCents: null };
  const wrong = (): Errors => ({
    ...(!picker && { pickerId: "Choose a picker." }), ...(!berry && { productId: "Choose a berry." }),
    ...((!values.businessDate || values.businessDate < firstDay || values.businessDate > today) && { businessDate: "Choose today or a day at most 31 days ago." }),
    ...wrongLitres(values, prices),
  });
  const form = useDialogForm(wrong, async () => {
    const saved = await send<SavedPurchase>(PURCHASES_PATH, "POST", { pickerId: values.pickerId, productId: values.productId, businessDate: values.businessDate, priceVersion: berry!.priceVersion, ...commandOf(values, prices, idempotencyKey) });
    saySaved(values, prices, picker!.name, saved);
    onSaved();
  }, litresFailure);
  const change = (next: Partial<typeof values>) => { setValues((current) => ({ ...current, ...next })); form.typed(...Object.keys(next).map((name) => FIELD_OF[name as keyof LitresText] ?? name)); };
  const blocked = !team.length || !berries.length;
  return <FormDialog title="Buy berries without a trip" description="Somebody in the team picked on their own. The berries must pass the same check." form={form} submitLabel="Save litres" blocked={blocked} onClose={onClose} onLoadLatest={onLoadLatest}>
    {!team.length && <AdminNote kind="blocking-warning" title="Nobody is in the team yet." text="Add people to the team in Pickers first." />}
    {!berries.length && <AdminNote kind="blocking-warning" title="No berry has a usual price." text="Add one in Settings, Picker prices." />}
    {!blocked && <>
      <div className="ui-season-pair">
        <AdminField label="Picker" error={form.errors.pickerId}>{(control) => <AdminSelect {...control} value={values.pickerId} onChange={(event) => change({ pickerId: event.target.value })}><option value="">Not chosen</option>{team.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</AdminSelect>}</AdminField>
        <AdminField label="Berry" error={form.errors.productId}>{(control) => <AdminSelect {...control} value={values.productId} onChange={(event) => change({ productId: event.target.value })}>{berries.map(({ productId, name }) => <option key={productId} value={productId}>{name}</option>)}</AdminSelect>}</AdminField>
        <AdminField label="Day" error={form.errors.businessDate}>{(control) => <input {...control} type="date" min={firstDay} max={today} value={values.businessDate} onChange={(event) => change({ businessDate: event.target.value })} />}</AdminField>
      </div>
      <LitresFields values={values} prices={prices} levels={levels} usual canPay errors={form.errors} onChange={change} />
    </>}
  </FormDialog>;
}

const purchaseLine = (purchase: BerryPurchase) => `${purchase.sellerName}, ${orderLitres(purchase.cleanMl + purchase.needsCleaningMl)} of ${purchase.berry.toLowerCase()}, ${orderMoney(purchase.totalCents)}`;

type ChangeProps = { purchase: BerryPurchase; onClose: () => void; onLoadLatest: () => Promise<void>; onSaved: () => void };

/** The money moved outside the system; this only writes it down. */
export function PayPurchaseDialog({ purchase, today, onClose, onLoadLatest, onSaved }: ChangeProps & { today: string }) {
  const [method, setMethod] = useState<PickerPaymentMethod>("MOBILEPAY");
  const [paidOn, setPaidOn] = useState(today);
  const form = useDialogForm(() => paidOn && paidOn >= purchase.businessDate && paidOn <= today ? {} : { paidOn: "Choose a day from the day of the berries to today." }, async () => {
    await send(purchasePath(purchase.id), "PATCH", { action: "pay", method, paidOn, expectedVersion: purchase.version });
    sayPaid(purchase.totalCents, method, purchase);
    onSaved();
  }, changeFailure);
  return <FormDialog title="Mark as paid" description={purchaseLine(purchase)} form={form} submitLabel={`Mark ${orderMoney(purchase.totalCents)} as paid`} onClose={onClose} onLoadLatest={onLoadLatest}>
    <MethodField value={method} onChange={setMethod} />
    <AdminField label="Paid on" error={form.errors.paidOn}>{(control) => <input {...control} type="date" min={purchase.businessDate} max={today} value={paidOn} onChange={(event) => { setPaidOn(event.target.value); form.typed("paidOn"); }} />}</AdminField>
  </FormDialog>;
}

export function CancelPurchaseDialog({ purchase, onClose, onLoadLatest, onSaved }: ChangeProps) {
  const [reason, setReason] = useState("");
  const form = useDialogForm(() => reason.trim().length < 2 ? { reason: "Write a short reason." } : {}, async () => {
    await send(purchasePath(purchase.id), "PATCH", { action: "cancel", reason, expectedVersion: purchase.version });
    showAdminToast("Record cancelled");
    onSaved();
  }, changeFailure);
  return <FormDialog title="Cancel this record?" description={purchaseLine(purchase)} form={form} submitLabel="Cancel the record" cancelLabel="Keep it" destructive onClose={onClose} onLoadLatest={onLoadLatest}>
    <AdminField label="Why" hint="For your bookkeeping. The picker does not see it." error={form.errors.reason}>{(control) => <textarea {...control} rows={3} maxLength={500} value={reason} onChange={(event) => { setReason(event.target.value); form.typed("reason"); }} />}</AdminField>
    {purchase.paidMethod && <AdminNote kind="blocking-warning" text={`You already paid ${orderMoney(purchase.totalCents)} ${purchase.paidMethod === "CASH" ? "in cash" : `with ${PAYMENT_METHOD_NAMES[purchase.paidMethod]}`}. Agree about the money with the picker yourselves.`} />}
    <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>The record stays under Cancelled. After this, {purchase.tripId ? "write the right litres on the trip" : "write a new purchase"}.</p></div>
  </FormDialog>;
}
