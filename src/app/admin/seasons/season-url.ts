/** The seasons page with one season open. */
export const seasonUrl = (id: string) => `/admin/seasons?${new URLSearchParams({ open: id })}`;

/** The seasons page with a form on top: an empty season, or a copy of one (#1247). `berry` arrives ticked in the guided setup (#830). */
export type SeasonForm = "new" | "copy";
export const seasonFormUrl = (form: SeasonForm, id?: string, berry?: string) => `/admin/seasons?${new URLSearchParams({ ...(id && { open: id }), form, ...(berry && { berry }) })}`;
