/** Rules of the usual picker prices that the page and the server share (#1188). No database here, so the page can use them. */

/** The highest usual price, 100,00 €. It only catches typing mistakes. */
export const MAX_PICKER_PRICE_CENTS = 10_000;
export const PICKER_LEVEL_TEXT_MAX = 200;

export type PickerPriceInput = { cleanCents: number | null; needsCleaningCents: number | null };
export const PICKER_LEVEL_FIELDS = ["cleanFi", "cleanEn", "needsCleaningFi", "needsCleaningEn"] as const;
export type PickerLevels = Record<(typeof PICKER_LEVEL_FIELDS)[number], string>;

/** The rules the page checks too, so a save never stops halfway. */
export function pickerPriceProblems({ cleanCents, needsCleaningCents }: PickerPriceInput): Partial<Record<keyof PickerPriceInput, string>> {
  const amount = (cents: number | null) => cents === null ? null
    : !Number.isInteger(cents) ? "Use whole cents, such as 2,50."
      : cents < 1 ? "Write more than 0 €."
        : cents > MAX_PICKER_PRICE_CENTS ? "Write at most 100 €." : null;
  const clean = amount(cleanCents);
  const needs = amount(needsCleaningCents)
    ?? (needsCleaningCents !== null && cleanCents === null ? "Write the price for Clean first."
      : needsCleaningCents !== null && cleanCents !== null && needsCleaningCents > cleanCents ? "Use at most the price for Clean." : null);
  return { ...(clean && { cleanCents: clean }), ...(needs && { needsCleaningCents: needs }) };
}

/** What is wrong with the text of a level, if anything. */
export function pickerLevelProblem(text: string) {
  const trimmed = text.trim();
  return !trimmed ? "Write what the level means." : trimmed.length > PICKER_LEVEL_TEXT_MAX ? `Use at most ${PICKER_LEVEL_TEXT_MAX} letters.` : null;
}
