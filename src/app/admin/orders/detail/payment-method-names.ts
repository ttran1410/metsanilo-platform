import { PAYMENT_METHOD_NAMES } from "@/domain/payment-method-names";
import type { PaymentMethod } from "@/domain/payment-methods";

/** Also names a method that was turned off after the payment. */
export const methodName = (method: string) => PAYMENT_METHOD_NAMES[method as PaymentMethod] ?? method;
/** The enabled methods in the order staff use them. */
export const methodOptions = (enabled: readonly string[]) => Object.entries(PAYMENT_METHOD_NAMES).filter(([value]) => enabled.includes(value)).map(([value, label]) => ({ value, label }));
