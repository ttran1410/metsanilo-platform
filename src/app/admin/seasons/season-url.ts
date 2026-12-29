/** The seasons page with one season open. */
export const seasonUrl = (id: string) => `/admin/seasons?${new URLSearchParams({ open: id })}`;
