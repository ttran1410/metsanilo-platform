import type { PaymentMethod } from "./payment-methods";

/** What staff call each payment method. Without imports that run, so client components can use it too. */
export const PAYMENT_METHOD_NAMES: Readonly<Record<PaymentMethod, string>> = { MOBILEPAY: "MobilePay", CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", OTHER: "Other" };

/** How customers read each way to pay, in the order they read them. "Other" is for staff only and never told. */
const WAYS: Record<"fi" | "en", Partial<Record<PaymentMethod, string>>> = {
  fi: { CASH: "käteisellä", BANK_TRANSFER: "tilisiirrolla", MOBILEPAY: "MobilePaylla", CARD: "kortilla" },
  en: { CASH: "in cash", BANK_TRANSFER: "by bank transfer", MOBILEPAY: "with MobilePay", CARD: "by card" },
};

/**
 * The one sentence that tells customers how they pay, made from the methods in use (#1198). The chat and Settings,
 * Payment methods show it; How it works, the confirmation and the reservation page are to follow.
 */
export function paymentText(methods: readonly PaymentMethod[], locale: "fi" | "en") {
  const ways = Object.entries(WAYS[locale]).filter(([method]) => methods.includes(method as PaymentMethod)).map(([, way]) => way);
  const list = ways.length > 1 ? `${ways.slice(0, -1).join(", ")} ${locale === "fi" ? "tai" : "or"} ${ways.at(-1)}` : ways[0];
  return locale === "fi"
    ? `Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa${list ? ` ${list}` : ""}, kun noudat marjat tai kun tuomme ne sinulle.`
    : `You don’t need to pay anything in advance. You can pay${list ? ` ${list}` : ""} when you collect your berries or when we deliver them.`;
}
