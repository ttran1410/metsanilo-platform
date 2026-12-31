import type { ContactChannel } from "@/domain/order-transitions";
import { LINK_PLACE } from "@/domain/order-message";
import { phoneDigits } from "@/domain/phone-number";
import { facebookLink } from "../orders/list/order-presentation";

/** A message can also go by email, which is not a way to confirm (#1263). */
export type MessageWay = ContactChannel | "EMAIL";

/** The message with the real address where staff see `LINK_PLACE`. `path` comes from the server; the website's own address is the one staff are on. */
export const withPrivateLink = (text: string, path: string) => text.replaceAll(LINK_PLACE, `${window.location.origin}${path}`);

/** Opens the message in the person's own app. Facebook takes no text, so there staff copy it first. */
export function messageLink({ mobile, email, facebookProfile }: { mobile?: string | null; email?: string | null; facebookProfile?: string | null }, way: MessageWay, text: string) {
  const body = encodeURIComponent(text);
  if (way === "SMS" && mobile) return `sms:${mobile}?&body=${body}`; // iPhone reads "&body", Android "?body".
  if (way === "WHATSAPP" && mobile) return `https://wa.me/${phoneDigits(mobile)}?text=${body}`;
  if (way === "EMAIL" && email) return `mailto:${email}?body=${body}`;
  return way === "FACEBOOK" ? facebookLink(facebookProfile ?? null) : null;
}
