import { buildAnswer, type ChatAnswer } from "./answer";
import type { Match } from "./match";
import { berriesToOrder, orderTurn, type OrderDraft, type OrderNote } from "./order";
import { forStaff, readOrder, saysStop, saysYes, states, wantsOrder } from "./order-words";
import { bareLitres } from "./read-numbers";
import { answerFrom, type ChatQuestion, type ChatShop } from "./shop";

/** What the customer says to the chat: a question, or a step of an open order with its draft. A pressed choice is only in the draft. */
export type ChatMessage = ChatQuestion | { locale: ChatQuestion["locale"]; draft: OrderDraft } | (ChatQuestion & { draft: OrderDraft });

/** `counted`: what the day's count calls it. Null for a step of an order, which is no question. */
export type ChatReply = { answer: ChatAnswer; match?: Match; counted: string | null };

const NOTHING: ChatAnswer = { topic: null, blocks: [], next: [], staff: false, askHelped: false };

/**
 * The answer to a message, with the order it starts or continues (#1210). A question never starts an order, and one in the
 * middle is answered before the open step. What only staff do ends the order.
 */
export function replyTo(shop: ChatShop, message: ChatMessage): ChatReply {
  const draft = "draft" in message ? message.draft : undefined;
  const typed = "question" in message ? message.question : undefined;
  const facts = { ...shop.facts, orders: shop.ordersOn && !draft && berriesToOrder(shop.facts).length > 0 };
  const from = { ...shop, facts };

  if (!draft) {
    const { match, answer, counted } = answerFrom(from, message as ChatQuestion);
    if (typed !== undefined && facts.orders) {
      const read = readOrder(typed, shop.berries, shop.today);
      const open = berriesToOrder(shop.facts);
      // A berry that cannot be reserved now gets its usual answer.
      if (wantsOrder(typed, match, read) && (!read.productIds.length || open.some(({ id }) => read.productIds.includes(id)))) {
        return { answer: { ...NOTHING, order: orderTurn({}, shop.facts, read) }, counted: null };
      }
    }
    return { answer, match, counted };
  }

  const turn = (first: OrderNote[] = [], read?: ReturnType<typeof readOrder>): ChatAnswer => {
    const order = orderTurn(draft, shop.facts, read, first);
    // The shop was paused, or the last litres went, while the order was open. The usual answer says so.
    return order ? { ...NOTHING, order } : { ...buildAnswer({ kind: "topic", key: "days", found: [] }, facts), topic: null, askHelped: false };
  };
  if (typed === undefined && !("topic" in message)) return { answer: turn(), counted: null };

  if (typed !== undefined) {
    if (saysStop(typed)) return { answer: { ...NOTHING, orderStopped: true }, counted: null };
    if (saysYes(typed)) {
      const answer = turn();
      return { answer: answer.order?.step === "details" ? turn([{ kind: "press-button" }]) : answer, counted: null };
    }
  }
  const { match, answer, counted } = answerFrom(from, message as ChatQuestion);
  if (forStaff(match)) return { answer, match, counted };
  if (typed !== undefined && states(typed)) {
    // "40" answers "How much?".
    const litres = draft.volumeMl === undefined ? bareLitres(typed) : undefined;
    const read = litres === undefined ? readOrder(typed, shop.berries, shop.today) : { productIds: [], amountMl: litres * 1000, amountUnclear: false, dayUnclear: false };
    if (read.productIds.length || read.amountMl !== undefined || read.amountUnclear || read.day || read.dayUnclear || read.method) return { answer: turn([], read), counted: null };
  }
  const { order } = turn([{ kind: "continue" }]);
  // Words that the chat did not understand here can be an answer to its own question, such as a name. They are not kept or counted.
  return { answer: { ...answer, askHelped: false, ...(order && { order }) }, counted: match.kind === "none" ? null : counted, ...(match.kind !== "none" && { match }) };
}
