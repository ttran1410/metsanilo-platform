import type { ContactChannel } from "@/domain/order-transitions";
import { phoneDigits } from "@/domain/phone-number";
import { facebookLink } from "../orders/list/order-presentation";

/** A message can also go by email, which is not a way to confirm (#1263). */
export type MessageWay = ContactChannel | "EMAIL";

/** Opens the message in the person's own app. Facebook takes no text, so there staff copy it first. */
export function messageLink({ mobile, email, facebookProfile }: { mobile?: string | null; email?: string | null; facebookProfile?: string | null }, way: MessageWay, text: string) {
  const body = encodeURIComponent(text);
  if (way === "SMS" && mobile) return `sms:${mobile}?&body=${body}`; // iPhone reads "&body", Android "?body".
  if (way === "WHATSAPP" && mobile) return `https://wa.me/${phoneDigits(mobile)}?text=${body}`;
  if (way === "EMAIL" && email) return `mailto:${email}?body=${body}`;
  return way === "FACEBOOK" ? facebookLink(facebookProfile ?? null) : null;
}
