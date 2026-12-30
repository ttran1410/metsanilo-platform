/** The row without these fields: they stay in the database, but the answer does not carry them. */
export function withoutFields<T extends object, K extends keyof T>(row: T, fields: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(row).filter(([field]) => !(fields as readonly PropertyKey[]).includes(field))) as Omit<T, K>;
}
