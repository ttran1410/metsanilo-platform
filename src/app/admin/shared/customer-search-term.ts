/** Numbers are stored as +358…, so a typed 040 must look for that. */
export function customerSearchTerm(typed: string) {
  const text = typed.trim();
  if (!/^[\d\s+()-]+$/.test(text)) return text;
  const digits = text.replace(/[^\d+]/g, "");
  return digits.startsWith("00") ? `+${digits.slice(2)}` : digits.startsWith("0") ? `+358${digits.slice(1)}` : digits;
}
