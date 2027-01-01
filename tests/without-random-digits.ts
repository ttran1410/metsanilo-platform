/**
 * The value as text, without random IDs and times. Use it before you check that a short number, such as a price or a part
 * of a phone number, is not in there: an ID such as `41002378-…` or a time such as `12.555Z` can hold the same digits by chance.
 */
export const withoutRandomDigits = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value))
  .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "")
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "");
