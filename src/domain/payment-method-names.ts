import type { PaymentMethod } from "./payment-methods";

/** What staff call each payment method. Without imports that run, so client components can use it too. */
export const PAYMENT_METHOD_NAMES: Readonly<Record<PaymentMethod, string>> = { MOBILEPAY: "MobilePay", CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", OTHER: "Other" };
