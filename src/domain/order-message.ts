import type { orders } from "@/db/schema";
import { formatEuros, formatLitres, formatStorefrontDate, type Locale } from "@/lib/format";

/** What staff tell the customer about: the order is confirmed, ready, or on its way. */
export type MessageMoment = "CONFIRMED" | "READY" | "OUT_FOR_DELIVERY";
export type MessageOrder = Pick<typeof orders.$inferSelect, "locale" | "customerName" | "productNameFi" | "productNameEn" | "volumeMl" | "fulfillmentDate" | "fulfillmentMethod" | "pickupName" | "pickupTime" | "itemSubtotalCents" | "finalTotalCents">;

const euros = (cents: number, locale: Locale) => formatEuros(cents, locale).replace(/[.,]00(?=\D|$)/, "");
/** One sentence of parts, with one full stop, also after "12.8.". */
const sentence = (start: string, ...parts: Array<string | null | undefined>) => `${start} ${parts.filter(Boolean).join(", ")}`.trim().replace(/\.?$/, ".");
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/**
 * The message staff can send, in the order's language (#925). The berry stands in its basic form, because the code
 * cannot bend Finnish words. `today` is the shop's day.
 */
export function orderMessage(order: MessageOrder, moment: MessageMoment, today: string) {
  const { locale, fulfillmentDate: day } = order;
  const fi = locale === "fi";
  const pickup = order.fulfillmentMethod === "PICKUP";
  const berries = `${fi ? order.productNameFi : order.productNameEn} ${formatLitres(order.volumeMl, locale)} l`;
  const date = formatStorefrontDate(day, locale, fi ? { day: "numeric", month: "numeric" } : { day: "numeric", month: "long" });
  const weekday = formatStorefrontDate(day, locale, { weekday: "long" });
  const by = pickup && order.pickupTime ? fi ? ` klo ${order.pickupTime.replace(":", ".")} mennessä` : ` by ${order.pickupTime}` : "";
  /** "torstaina 12.8.": every Finnish weekday takes the same ending. */
  const onDay = day === today ? fi ? "tänään" : "today" : fi ? `${weekday}na ${date}` : `on ${weekday} ${date}`;
  /** The planned day is over, so the message leaves it out, with its time. */
  const late = day < today;

  const lines: string[] = [];
  if (moment === "CONFIRMED") {
    lines.push(sentence(fi ? "Varauksesi on vahvistettu:" : "Your reservation is confirmed:", berries,
      late ? null : pickup ? `${weekday} ${date}${by}` : fi ? `kotiinkuljetus ${weekday}na ${date}` : `delivery on ${weekday} ${date}`, pickup ? order.pickupName : null));
    if (order.finalTotalCents === null) lines.push(fi ? `Marjojen hinta ${euros(order.itemSubtotalCents, locale)}. Ilmoitamme kuljetusmaksun erikseen.` : `The berries cost ${euros(order.itemSubtotalCents, locale)}. We will tell you the delivery fee separately.`);
    else lines.push(`${fi ? "Hinta" : "Price"} ${euros(order.finalTotalCents, locale)}${pickup ? "" : fi ? ", sisältää kuljetuksen" : ", delivery included"}.`);
  } else if (moment === "OUT_FOR_DELIVERY") {
    lines.push(sentence(fi ? "Marjasi ovat matkalla:" : "Your berries are on the way:", berries));
  } else if (pickup) {
    lines.push(sentence(fi ? "Marjasi ovat valmiina:" : "Your berries are ready:", berries));
    if (!late) lines.push(sentence(fi ? "Voit noutaa ne" : "You can pick them up", `${onDay}${by}`, order.pickupName));
    else if (order.pickupName) lines.push(sentence(fi ? "Noutopaikka:" : "Pickup point:", order.pickupName));
  } else {
    lines.push(sentence(fi ? "Marjasi on pakattu:" : "Your berries are packed:", berries));
    if (!late) lines.push(sentence(fi ? "Tuomme ne" : "We will bring them", onDay));
  }
  // A text message with a no-break space is sent as a longer kind of message.
  return `${fi ? "Hei" : "Hello"} ${firstName(order.customerName)}! ${lines.join(" ")}\n${fi ? "Terveisin" : "Best regards,"} Metsänilo`.replace(/[\u00a0\u202f]/g, " ");
}
