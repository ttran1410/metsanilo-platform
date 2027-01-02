"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Info } from "lucide-react";
import { formatStorefrontDate, instantInTimezone, localTimeInTimezone, todayInTimezone } from "@/lib/format";
import { permissionLabel } from "@/lib/permissions";
import { AdminButton, AdminField, AdminSegmented, AdminSelect } from "../../ui/admin-controls";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { euroText, parseEuros } from "../detail/order-facts";
import { methodName, methodOptions } from "../detail/payment-method-names";
import { clock, orderMoney } from "../list/order-presentation";
import { canOrderSeveral, contactErrors, contactValues, deliveryErrors, deliveryValues, emptyDraft, findPackage, isChangedPackage, itemKey, packagesText, saveOrderForm, useOrderDraft, useOrderSources, type FormProduct, type OrderFieldErrors, type Shown } from "./order-form-model";
import { AddressFields, BerryFields, Choices, CustomerFields, FormSection, MethodChoice, MoneyRows, OrderFormPage, SummaryRows, withChange, type FormBanner } from "./order-form-parts";
import { CustomerAbout } from "./customer-question";
import { useOrderCustomer } from "./use-order-customer";
import { shopTimezone } from "../../shared/shop-location";

type PastOrderProps = { products: FormProduct[]; /** The ones that are turned on (#926). */ paymentMethods: string[]; canSearchCustomers?: boolean; /** Adding a second name to a customer needs `customers.write`. */ canChangeCustomers?: boolean; canReadOrders?: boolean; /** A payment on a past order needs `orders.payment.write` as well (#754). */ canRecordPayment?: boolean };

/** Starts again with an empty form after an order that this person cannot open. */
export function PastOrder(props: PastOrderProps) {
  const [round, setRound] = useState(0);
  return <PastOrderForm key={round} {...props} onAgain={() => setRound(round + 1)} />;
}

const stepOf = (errors: OrderFieldErrors) => errors.customerName || errors.mobile || errors.email || errors.facebookProfile || errors.orderSource ? 0 : errors.paymentAmountCents || errors.reason ? (errors.fulfillmentDate || errors.completedAt || errors.deliveryFee || errors.postalCode ? 1 : 2) : 1;

function PastOrderForm({ products, paymentMethods, canSearchCustomers = false, canChangeCustomers = false, canReadOrders = false, canRecordPayment = false, onAgain }: PastOrderProps & { onAgain: () => void }) {
  const router = useRouter();
  const phone = usePhone();
  const timezone = shopTimezone();
  const today = todayInTimezone(timezone);
  /** One opened form records one past order, whatever is edited between attempts (#766). */
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { draft, set, changed, errors, setErrors } = useOrderDraft(emptyDraft(products, ""));
  const who = useOrderCustomer(draft, set, { past: true, canRead: canSearchCustomers });
  const { customer } = who;
  /** Set when the day is chosen, not on every render: a retry a minute later must send the same time (#766). */
  const [defaultTime, setDefaultTime] = useState("");
  const [typedTime, setTypedTime] = useState<string | null>(null);
  const time = typedTime ?? defaultTime;
  const methods = methodOptions(paymentMethods);
  const takesPayment = canRecordPayment && methods.length > 0;
  const [paid, setPaid] = useState(takesPayment);
  const [paidWith, setPaidWith] = useState(methods.some(({ value }) => value === "CASH") ? "CASH" : methods[0]?.value ?? "");
  /** The total stands in only while the field is untouched; what somebody typed is never replaced (#815). */
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [step, setStep] = useState(0);
  const [banner, setBanner] = useState<FormBanner | null>(null);
  const [saving, setSaving] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const running = useRef(false);
  const sources = useOrderSources();

  const pack = findPackage(products, draft);
  const delivery = draft.fulfillmentMethod === "DELIVERY";
  const itemCents = (pack?.priceCents ?? 0) * draft.quantity;
  const feeCents = delivery ? parseEuros(draft.deliveryFee) : 0;
  const totalCents = feeCents === null ? null : itemCents + feeCents;
  const total = totalCents === null ? "Fee missing" : orderMoney(totalCents);
  const paidCents = typedAmount === null ? totalCents : parseEuros(typedAmount);
  const berry = products.find(({ product }) => product.id === draft.productId)?.product.nameEn.toLowerCase();

  const clearError = (field: keyof OrderFieldErrors) => setErrors((old) => ({ ...old, [field]: undefined }));
  const say = (title: string, text: string, action?: FormBanner["action"], forQuestion = false, refused?: Shown) => setBanner((old) => ({ title, text, action, attempt: (old?.attempt ?? 0) + 1, forQuestion, refused }));
  const shown: Shown = { item: itemKey(draft), cents: itemCents, volumeMl: (pack?.volumeMl ?? 0) * draft.quantity };
  if (banner?.forQuestion && !who.question) setBanner(null);
  function refuse(wrong: OrderFieldErrors) {
    const count = Object.keys(wrong).length;
    setErrors(wrong);
    if (phone) setStep(stepOf(wrong));
    say("Not recorded.", `Fix ${count} ${count === 1 ? "field" : "fields"}.`);
  }

  function askFirst(title: string) {
    if (phone) setStep(0);
    say(title, "Answer the question about the customer first.", undefined, true);
  }

  function handoverErrors(): OrderFieldErrors {
    const day = draft.fulfillmentDate;
    const badDay = !day ? "Choose the day." : day > today ? "Choose today or earlier." : undefined;
    const badTime = badDay ? undefined : !time ? "Enter the time." : instantInTimezone(day, time, timezone) > new Date() ? "The time cannot be in the future." : undefined;
    return { ...(badDay && { fulfillmentDate: badDay }), ...(badTime && { completedAt: badTime }), ...deliveryErrors(draft, { address: false, fee: true }) };
  }
  function settlementErrors(): OrderFieldErrors {
    return {
      ...(paid && totalCents !== null && (!paidCents ? { paymentAmountCents: "Enter an amount above 0, or choose Not paid." } : paidCents > totalCents && { paymentAmountCents: `The total is only ${orderMoney(totalCents)}.` })),
      ...(reason.trim().length < 2 && { reason: "Write a short reason. It is kept in the audit log." }),
    };
  }

  async function record() {
    if (running.current) return;
    const wrong = { ...contactErrors(draft), ...handoverErrors(), ...settlementErrors() };
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    if (who.question) return askFirst("Not recorded.");
    running.current = true;
    setSaving(true);
    setBanner(null);
    const { productId, packageId, quantity, fulfillmentDate, fulfillmentMethod } = draft;
    const result = await saveOrderForm<{ id: string; publicReference: string }>("/api/admin/orders/historical", "POST", {
      idempotencyKey, source: draft.orderSource, productId, packageId, quantity, fulfillmentDate, fulfillmentMethod, customerId: customer?.id, ...(who.answers.length > 0 && { customerAnswers: who.answers }), ...contactValues(draft), ...deliveryValues(draft),
      completedStatus: delivery ? "DELIVERED" : "PICKED_UP", completedAt: instantInTimezone(fulfillmentDate, time, timezone).toISOString(), itemSubtotalCents: itemCents, ...(pack && { shownVolumeMl: shown.volumeMl }), reason: reason.trim(),
      ...(paid && { paymentAmountCents: paidCents, paymentMethod: paidWith }),
    });
    running.current = false;
    setSaving(false);
    if ("failure" in result) {
      const { title, text, code, unknown: lost, fields, question } = result.failure;
      setUnknown(lost);
      if (question && who.show(question)) return askFirst("Not recorded.");
      if (isChangedPackage(code)) {
        router.refresh();
        return say("Not recorded.", "", undefined, false, shown);
      }
      return Object.keys(fields).length > 0 ? refuse(fields) : say(lost ? title : "Not recorded.", text);
    }
    if (!canReadOrders) { showAdminToast(`Past order ${result.saved.publicReference} recorded`); onAgain(); return; }
    showAdminToast("Past order recorded");
    router.replace(`/admin/orders/${encodeURIComponent(result.saved.id)}`);
  }

  const customerFields = <CustomerFields draft={draft} set={set} errors={errors} phone={phone} title="Who got the berries?" sources={sources} withLanguage={false} customer={customer} canSearch={canSearchCustomers} onCustomer={who.choose} linkOnly about={<CustomerAbout who={who} draft={draft} set={set} phone={phone} canChangeCustomers={canChangeCustomers} />} />;
  const berries = <BerryFields draft={draft} set={set} phone={phone} products={products} />;
  const method = <MethodChoice draft={draft} set={set} words={phone ? ["Picked up", "Delivered"] : undefined} />;
  const handover = <>
    <div className="ui-entry-row">
      {phone ? <div className="ui-field">{method}</div> : <div className="ui-field"><span className="ui-field-label">Handover</span>{method}</div>}
      <AdminField label="Day" error={errors.fulfillmentDate}>{(control) => <input {...control} type="date" name="fulfillmentDate" max={today} value={draft.fulfillmentDate} onChange={(event) => {
        const day = event.target.value;
        set({ fulfillmentDate: day });
        clearError("completedAt");
        setDefaultTime(day === today ? localTimeInTimezone(timezone) : "12:00");
      }} />}</AdminField>
      <AdminField label="Time" help={phone ? undefined : "If you do not know the time, keep 12.00. The time for returns is counted from it."} hint={phone ? "Not sure? Keep 12.00." : undefined} error={errors.completedAt}>{(control) => <input {...control} type="time" name="handoverTime" value={time} onChange={(event) => { setTypedTime(event.target.value); clearError("completedAt"); }} />}</AdminField>
    </div>
    <AddressFields draft={draft} set={set} errors={errors} phone={phone} optional fee={{}} />
  </>;
  const payment = <>
    <div className="ui-entry-row">
      <div className="ui-field">{!phone && <span className="ui-field-label">Payment</span>}<AdminSegmented label="Payment" value={paid ? "PAID" : "UNPAID"} options={[{ value: "PAID", label: "Paid", disabled: !takesPayment }, { value: "UNPAID", label: "Not paid" }]} onChange={(value) => { setPaid(value === "PAID"); clearError("paymentAmountCents"); }} /></div>
      {paid && <AdminField label="Amount €" error={errors.paymentAmountCents}>{(control) => <input {...control} name="amount" inputMode="decimal" autoComplete="off" value={typedAmount ?? (totalCents === null ? "" : euroText(totalCents))} onChange={(event) => { setTypedAmount(event.target.value); clearError("paymentAmountCents"); }} />}</AdminField>}
      {paid && (phone ? <div className="ui-field"><span className="ui-field-label">Paid with</span><Choices label="Paid with" kind="words" value={paidWith} options={methods.map(({ value, label }) => ({ value, title: label }))} onChange={setPaidWith} /></div>
        : methods.length > 4 ? <AdminField label="Paid with">{(control) => <AdminSelect {...control} value={paidWith} onChange={(event) => setPaidWith(event.target.value)}>{methods.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
          : <div className="ui-field"><span className="ui-field-label">Paid with</span><AdminSegmented label="Paid with" value={paidWith} options={methods} onChange={setPaidWith} /></div>)}
    </div>
    {!canRecordPayment && <p className="ui-entry-quiet">You can record the order. Adding its payment needs the permission “{permissionLabel("orders.payment.write")}”.</p>}
    {canRecordPayment && methods.length === 0 && <p className="ui-entry-quiet">No payment method is turned on, so the order is recorded as not paid.</p>}
  </>;
  const why = <AdminField label="Why is it recorded now?" help={phone ? undefined : "Kept in the audit log."} error={errors.reason}>{(control) => <input {...control} name="reason" maxLength={500} value={reason} placeholder="For example: sold at the market, written on paper" onChange={(event) => { setReason(event.target.value); clearError("reason"); }} />}</AdminField>;

  const longDay = draft.fulfillmentDate && draft.fulfillmentDate <= today ? formatStorefrontDate(draft.fulfillmentDate, "en", { day: "numeric", month: "long" }) : "";
  const amount = packagesText(draft.quantity, pack?.volumeMl ?? 0);
  const noLitres = `Does not use any litres. It counts in the reports for ${longDay || "the day you choose"}.`;

  async function goTo(next: number) {
    const wrong = next <= step ? {} : next === 1 ? contactErrors(draft) : handoverErrors();
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    if (next === 1 && step === 0 && await who.askNow()) return askFirst("Check the customer.");
    setBanner(null);
    setStep(next);
  }

  if (products.length === 0) return <main className="ui-entry"><AdminNote kind="blocking-warning" title="There are no berries." text="Add a product with a package first." /></main>;
  return (
    <OrderFormPage
      phone={phone} label="Past order" banner={withChange(banner, shown, canOrderSeveral(pack))} unsaved={changed || customer !== null || typedTime !== null || typedAmount !== null || reason !== "" || paid !== takesPayment} step={step} onStep={(next) => void goTo(next)} cancelHref={canReadOrders ? "/admin/orders" : "/admin/manual-orders"} onSubmit={() => void record()} total={total}
      mainButton={<AdminButton key="record" type="submit" kind="main" saving={saving}>{unknown ? "Try again" : "Record order"}</AdminButton>}
      sections={phone ? [
        customerFields,
        <FormSection key="what" title="What and when?">{berries}{handover}</FormSection>,
        <FormSection key="paid" title="Was it paid?">{payment}{why}</FormSection>,
      ] : [
        customerFields,
        <FormSection key="what" title="What did they get?">{berries}</FormSection>,
        <FormSection key="when" title="When and how?">{handover}</FormSection>,
        <FormSection key="paid" title="Was it paid?">{payment}</FormSection>,
        <section key="why" className="ui-entry-section">{why}</section>,
      ]}
      summary={phone ? <p className="ui-entry-quiet">{amount} {berry}{longDay && `, ${longDay}`}. Does not use any litres.</p> : <>
        <h2>Summary</h2>
        <SummaryRows rows={[
          { label: "Berries", value: `${amount} ${berry}` },
          { label: delivery ? "Delivered" : "Picked up", value: longDay ? `${longDay}${time && ` at ${clock(time)}`}` : draft.fulfillmentDate ? "Check the day" : "Not chosen" },
          { label: "Paid", value: !paid ? "Not paid" : paidCents ? `${orderMoney(paidCents)}, ${methodName(paidWith).replace(/^[A-Z](?=[a-z]+( |$))/, (letter) => letter.toLowerCase())}` : "Check the amount" },
        ]} />
        <MoneyRows rows={[]} total={total} />
        <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{noLitres}</p></div>
      </>}
    />
  );
}
