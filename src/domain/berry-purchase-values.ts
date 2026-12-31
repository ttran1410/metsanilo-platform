/** The rules of a purchase from a picker that the admin, the picker's page and the server share (#1191). Nothing here reads the database. */

export const PURCHASE_VIEWS = ["to_pay", "paid", "cancelled"] as const;
export type PurchaseView = (typeof PURCHASE_VIEWS)[number];
/** How the shop pays a picker. The payment methods in Settings are for customers and decide nothing here. */
export const PICKER_PAYMENT_METHODS = ["MOBILEPAY", "CASH", "BANK_TRANSFER"] as const;
export type PickerPaymentMethod = (typeof PICKER_PAYMENT_METHODS)[number];

/** The most litres of one level in one purchase. It only catches typing mistakes. */
export const MAX_PURCHASE_ML = 500_000;
/** How far back the day of berries without a trip can be. */
export const PURCHASE_DAYS_BACK = 31;
export const CANCEL_REASON_MAX = 500;
/** How long the privacy notice keeps a purchase: full years after the year it was recorded, paid or cancelled in, whichever is latest. */
export const PURCHASE_KEPT_YEARS = 6;
/** What the accountant's list can hold. */
export const PURCHASE_LIST_CHOICES = ["paid", "to_pay", "cancelled", "all"] as const;
export type PurchaseListChoice = (typeof PURCHASE_LIST_CHOICES)[number];

export type PurchaseLitres = { cleanMl: number; needsCleaningMl: number };
/** Cents for one litre. No price for Needs cleaning means that the shop does not buy it. */
export type PurchasePrices = { cleanPriceCents: number; needsCleaningPriceCents: number | null };

/** One level in whole cents, half a cent up. */
export const levelCents = (ml: number, centsPerLitre: number) => Math.floor((ml * centsPerLitre + 500) / 1000);
/** Each level is rounded first, so the lines people see always add up to the sum. */
export const purchaseCents = ({ cleanMl, needsCleaningMl }: PurchaseLitres, { cleanPriceCents, needsCleaningPriceCents }: PurchasePrices) =>
  levelCents(cleanMl, cleanPriceCents) + levelCents(needsCleaningMl, needsCleaningPriceCents ?? 0);

/** 2027-014, as people read and write it on a receipt. */
export const purchaseNumber = ({ recordYear, recordNumber }: { recordYear: number; recordNumber: number }) => `${recordYear}-${String(recordNumber).padStart(3, "0")}`;

/** What is wrong with the litres and the check, by field. The dialog and the server use the same rules. */
export function purchaseProblems({ cleanMl, needsCleaningMl, qualityPassed }: PurchaseLitres & { qualityPassed: boolean }, prices: PurchasePrices): Partial<Record<"qualityPassed" | keyof PurchaseLitres, string>> {
  const amount = (ml: number) => !Number.isInteger(ml) || ml < 0 ? "Write the litres, such as 10 or 2,5." : ml > MAX_PURCHASE_ML ? `Use at most ${MAX_PURCHASE_ML / 1000} litres.` : undefined;
  const needs = amount(needsCleaningMl) ?? (needsCleaningMl > 0 && prices.needsCleaningPriceCents === null ? "Only clean berries are bought here." : undefined);
  // Nothing, or so little that it is worth no cent.
  const clean = amount(cleanMl) ?? (!needs && purchaseCents({ cleanMl, needsCleaningMl }, prices) < 1 ? "Write litres for at least one level." : undefined);
  return {
    ...(!qualityPassed && { qualityPassed: "Look at the berries together first, then tick this." }),
    ...(clean && { cleanMl: clean }),
    ...(needs && { needsCleaningMl: needs }),
  };
}
