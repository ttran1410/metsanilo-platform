import type { PaymentMethod } from "@/domain/payment-methods";

const NAMES: Record<PaymentMethod, string> = { MOBILEPAY: "MobilePay", CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", OTHER: "Other" };

/** Also names a method that was turned off after the payment. */
export const methodName = (method: string) => NAMES[method as PaymentMethod] ?? method;
/** The enabled methods in the order staff use them. */
export const methodOptions = (enabled: readonly string[]) => Object.entries(NAMES).filter(([value]) => enabled.includes(value)).map(([value, label]) => ({ value, label }));
