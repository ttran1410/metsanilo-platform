import { useEffect, useRef, useState } from "react";
import type { ContactField, CustomerAnswer, CustomerOffer, CustomerQuestion } from "@/domain/order-customer";
import { loadCustomer } from "../../customers/customer-requests";
import type { CustomerRow } from "../../customers/types/customer-row";
import { adminRequest } from "../../shared/admin-response";
import { CONTACTS, isWhole, savedMobile, useSavedCustomer, type OrderDraft, type SetDraft } from "./order-form-model";

type Settled = { question: CustomerQuestion | null; offer: CustomerOffer | null };
/** An answer counts only for the values it was given for, so another name or number asks again. */
type Given = { answer: CustomerAnswer; values: Partial<OrderDraft> };
/** The number that leaves its owner when the order is saved. */
export type Move = { field: ContactField; from: string; to: string; isSaved: boolean };

const isActive = ({ values }: Given, draft: OrderDraft) => (Object.keys(values) as Array<keyof OrderDraft>).every((field) => draft[field] === values[field]);
const sameSubject = (one: CustomerAnswer, other: CustomerAnswer) => one.answer === "NEW_CUSTOMER" || other.answer === "NEW_CUSTOMER" ? one.answer === other.answer
  : one.customerId === other.customerId && ("field" in one ? one.field : null) === ("field" in other ? other.field : null);

/**
 * Who a new or past order is for (#1176): the chosen customer, the question the server would ask when this is saved, and
 * what somebody answered. The server decides again when the order is saved; `show` then brings its question here.
 */
export function useOrderCustomer(draft: OrderDraft, set: SetDraft, { start, past = false, canRead }: { /** The form was opened for this customer. */ start?: CustomerRow; past?: boolean; /** Without it a chosen customer fills in only the name. */ canRead: boolean }) {
  const { customer, choose } = useSavedCustomer(draft, set, { start, onlyEmpty: past });
  const [given, setGiven] = useState<Given[]>([]);
  const [moves, setMoves] = useState<Array<Move & { answer: CustomerAnswer }>>([]);
  const answers = given.filter((item) => isActive(item, draft)).map(({ answer }) => answer);
  const written = CONTACTS.filter((field) => field === "facebookProfile" ? draft[field].trim() : isWhole(field, draft[field]));
  const name = draft.customerName.trim();
  // Half a number asks nothing: it finds customers in the list below the field.
  const request = written.length === 0 ? null : JSON.stringify({
    name: name.length < 2 ? "" : name, ...Object.fromEntries(written.map((field) => [field, field === "mobile" ? savedMobile(draft.mobile) : draft[field].trim()])), customerId: customer?.id, answers, past,
  });
  const [settled, setSettled] = useState<(Settled & { request: string }) | null>(null);
  const known = request !== null && settled?.request === request ? settled : null;
  const isKnown = known !== null;
  const ask = (body: string, signal?: AbortSignal) => adminRequest<Settled>("/api/admin/orders/external/customer", { method: "POST", headers: { "content-type": "application/json" }, body, signal });
  useEffect(() => {
    if (request === null || isKnown) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // Without an answer nothing is shown here, and the server asks when the order is saved.
      void ask(request, controller.signal).then((data) => { if (!controller.signal.aborted && data) setSettled({ ...data, request }); }, () => undefined);
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [request, isKnown]);

  // An answer can load the customer first. By then the form may hold something else.
  const latest = useRef({ request, choose });
  useEffect(() => { latest.current = { request, choose }; });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  function give(answer: CustomerAnswer, fields: Array<keyof OrderDraft>) {
    setGiven((old) => [...old.filter((item) => !sameSubject(item.answer, answer)), { answer, values: Object.fromEntries(fields.map((field) => [field, draft[field]])) }]);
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
    customer, choose, answers, loading, pick,
    /** The customer that an answer chose could not be loaded. */
    failed: failed !== null && failed === request,
    question: known?.question ?? null,
    offer: known?.offer ?? null,
    move: moves.find(({ answer }) => answers.includes(answer)) ?? null,
    give,
    moveContact(answer: CustomerAnswer & { answer: "NEW_OWNER" }, move: Move) {
      give(answer, ["customerName", answer.field]);
      setMoves((old) => [...old, { ...move, answer }]);
    },
    undoMove: () => setGiven((old) => old.filter(({ answer }) => answer.answer !== "NEW_OWNER")),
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
