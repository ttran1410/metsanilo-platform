const WEIGHTS = [7, 9, 10, 5, 8, 4, 2];

/** Why a Finnish business ID (Y-tunnus) is not usable, or null when it is. The last digit is a modulo-11 check digit. */
export function businessIdProblem(value: string): string | null {
  if (!/^\d{7}-\d$/.test(value)) return "Use seven digits, a dash and one digit: 1234567-8.";
  const remainder = WEIGHTS.reduce((sum, weight, index) => sum + weight * Number(value[index]), 0) % 11;
  // A remainder of 1 would need the check digit 10, so no such ID is given out.
  const valid = remainder !== 1 && Number(value[8]) === (remainder === 0 ? 0 : 11 - remainder);
  return valid ? null : "The last digit does not match the others. Check the number.";
}
