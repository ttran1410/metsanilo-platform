import { useCallback, useEffect, useRef, useState } from "react";
import { CONTACT_FIELDS, type ContactField } from "@/domain/customer-search";
import type { CustomerAnswer, CustomerOffer, CustomerQuestion } from "@/domain/order-customer";
import { loadCustomer } from "../../customers/customer-requests";
import type { CustomerRow } from "../../customers/types/customer-row";
import { adminRequest } from "../../shared/admin-response";
import { isWhole, savedMobile, useSavedCustomer, type OrderDraft, type SetDraft } from "./order-form-model";

type Settled = { question: CustomerQuestion | null; offer: CustomerOffer | null };
/** An answer counts only for the values it was given for, so another name or number asks again. */
type Given = { answer: CustomerAnswer; values: Partial<OrderDraft>; move?: Move };
/** The number that leaves its owner when the order is saved. */
type Move = { field: ContactField; from: string; to: string; isSaved: boolean };

const isActive = ({ values }: Given, draft: OrderDraft) => (Object.keys(values) as Array<keyof OrderDraft>).every((field) => draft[field] === values[field]);
const sameSubject = (one: CustomerAnswer, other: CustomerAnswer) => one.answer === "NEW_CUSTOMER" || other.answer === "NEW_CUSTOMER" ? one.answer === other.answer
  : one.customerId === other.customerId && ("field" in one ? one.field : null) === ("field" in other ? other.field : null);

/** A saved order that is edited (#1178): its customer, once loaded, and the form as it was opened. */
type SavedOrder = { id: string; customerId: string | null; customer: CustomerRow | null; draft: OrderDraft };

/**
 * Who a new or past order is for (#1176): the chosen customer, the question the server would ask when this is saved, and
 * what somebody answered. The server decides again when the order is saved; `show` then brings its question here.
 */
export function useOrderCustomer(draft: OrderDraft, set: SetDraft, { start, past = false, canRead, order }: { /** The form was opened for this customer. */ start?: CustomerRow; past?: boolean; /** Without it a chosen customer fills in only the name. */ canRead: boolean; order?: SavedOrder }) {
  const { customer: chosen, choose: chooseSaved } = useSavedCustomer(draft, set, { start, onlyEmpty: past && !order, order: order?.draft });
  /** Somebody chose another customer for the saved order, or said that it is for somebody else. */
  const [touched, setTouched] = useState(false);
  const customer = order && !touched ? order.customer : chosen;
  const movesTo = order && touched && (chosen?.id ?? null) !== order.customerId ? chosen?.id ?? null : undefined;
  const [given, setGiven] = useState<Given[]>([]);
  const active = given.filter((item) => isActive(item, draft));
  const answers = active.map(({ answer }) => answer);
  /** Another customer, or none, starts again: an earlier answer could still give the order to somebody who was taken off. */
  const choose: typeof chooseSaved = (...chosen) => { setGiven([]); setTouched(true); chooseSaved(...chosen); };
  const written = CONTACT_FIELDS.filter((field) => field === "facebookProfile" ? draft[field].trim() : isWhole(field, draft[field]));
  const name = draft.customerName.trim();
  // Half a number asks nothing: it finds customers in the list below the field.
  const requestNew = () => written.length === 0 ? null : JSON.stringify({
    name: name.length < 2 ? "" : name, ...Object.fromEntries(written.map((field) => [field, field === "mobile" ? savedMobile(draft.mobile) : draft[field].trim()])), customerId: customer?.id, answers, past,
  });
  /** Only what somebody changed on the saved order. The order page asks about a website order that waits. */
  function requestEdit({ draft: before, customerId }: SavedOrder) {
    const isEdited = (field: "customerName" | ContactField) => draft[field].trim() !== before[field].trim();
    const details = Object.fromEntries(CONTACT_FIELDS.filter((field) => isEdited(field) && (written.includes(field) || !draft[field].trim())).map((field) => [field, field === "mobile" ? savedMobile(draft.mobile) ?? null : draft[field].trim() || null]));
    const edited = { ...(isEdited("customerName") && name.length > 1 && { customerName: name }), ...details, customerId: movesTo };
    return movesTo === undefined && (!customerId || Object.keys(edited).length === 1) ? null : JSON.stringify({ ...edited, answers });
  }
  const request = order ? requestEdit(order) : requestNew();
  const [settled, setSettled] = useState<(Settled & { request: string }) | null>(null);
  const known = request !== null && settled?.request === request ? settled : null;
  const isKnown = known !== null;
  const url = order ? `/api/admin/orders/${order.id}/customer/check` : "/api/admin/orders/external/customer";
  const ask = useCallback((body: string, signal?: AbortSignal) => adminRequest<Settled>(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal }), [url]);
  useEffect(() => {
    if (request === null || isKnown) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // Without an answer nothing is shown here, and the server asks when the order is saved.
      void ask(request, controller.signal).then((data) => { if (!controller.signal.aborted && data) setSettled({ ...data, request }); }, () => undefined);
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [request, isKnown, ask]);

  // An answer can load the customer first. By then the form may hold something else.
  const latest = useRef({ request, choose });
  useEffect(() => { latest.current = { request, choose }; });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  function give(answer: CustomerAnswer, fields: Array<keyof OrderDraft>, move?: Move) {
    setGiven((old) => [...old.filter((item) => !sameSubject(item.answer, answer)), { answer, values: Object.fromEntries(fields.map((field) => [field, draft[field]])), move }]);
  }
  /** Chooses the customer. `keepName` leaves who orders as it is written, and `then` runs with them. */
  async function pick({ id, name: savedName, version }: { id: string; name: string; version: number }, { keepName = false, then }: { keepName?: boolean; then?: () => void } = {}) {
    if (loading) return;
    setFailed(null);
    let row: CustomerRow = { id, name: savedName, version, mobile: null, marketingConsent: false, marketingConsentStatus: "", updatedAt: "" };
    if (canRead) {
      setLoading(true);
      try {
        const { customer: loaded, metrics } = await loadCustomer(id);
        row = { ...loaded, metrics };
      } catch {
        setFailed(request);
        return;
      } finally {
        setLoading(false);
      }
      if (latest.current.request !== request) return;
    }
    latest.current.choose(row, undefined, { replaceName: !keepName });
    then?.();
  }

  return {
    customer, choose, past, answers, loading, pick,
    /** Somebody said that this person shares the customer's profile. It stays while staff switch between the two; only an answer that fits the order is saved. */
    sharedName: given.find(({ answer }) => answer.answer === "SHARED" && answer.customerId === customer?.id)?.values.customerName,
    /** Another customer than the saved order has, null for somebody else, and undefined when it keeps its own. */
    movesTo,
    /** The order is saved under this customer already. */
    isSaved: order !== undefined && movesTo === undefined,
    /** The customer that an answer chose could not be loaded. */
    failed: failed !== null && failed === request,
    question: known?.question ?? null,
    offer: known?.offer ?? null,
    move: active.find(({ move }) => move)?.move ?? null,
    give,
    undoMove: () => setGiven((old) => old.filter(({ move }) => !move)),
    /** The question before going on, also when it was not asked yet. Null when the server cannot say; it asks again when the order is saved. */
    async askNow(): Promise<CustomerQuestion | null> {
      if (request === null || known) return known?.question ?? null;
      try {
        const data = await ask(request);
        if (latest.current.request !== request) return null;
        setSettled({ ...data, request });
        return data.question;
      } catch { return null; }
    },
    /** The question that stopped the order. False when somebody changed the customer since, so it is asked for the new values. */
    show(question: CustomerQuestion) {
      if (request === null || latest.current.request !== request) return false;
      setSettled({ question, offer: null, request });
      return true;
    },
  };
}
export type OrderCustomer = ReturnType<typeof useOrderCustomer>;
