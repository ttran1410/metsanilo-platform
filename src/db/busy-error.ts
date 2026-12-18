export function isBusyDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = "code" in error ? String(error.code).toUpperCase() : "";
  const message = error.message.toLowerCase();
  return /^SQLITE_(BUSY|LOCKED)(_|$)/.test(code) ||
    /^(sqlite_(busy|locked)(_[a-z]+)?: )?(database is locked|database table is locked|database schema is locked)$/.test(message);
}
