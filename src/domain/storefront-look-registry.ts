type LookDefinition = {
  name: string;
  /** One line for the list of looks in the admin. */
  about?: string;
  /** Staff can try it but not publish it. Its missing pages are drawn by `classic`. */
  unfinished?: true;
  /** The first one is the default. Names say what staff and the try-out bar read. */
  themes: readonly [{ key: string; name: string }, ...{ key: string; name: string }[]];
};

/**
 * Every look with its own themes. Staff can publish whatever is on this list, except what is marked `unfinished`. `classic` is the shop before the redesign: never offered as a look, always the way back.
 */
export const STOREFRONT_LOOKS = {
  classic: {
    name: "The shop before the redesign",
    themes: [
      { key: "forest-harvest", name: "Forest harvest" },
      { key: "nordic-ink", name: "Nordic ink" },
      { key: "berry-season", name: "Berry season" },
      { key: "arctic-mist", name: "Arctic mist" },
      { key: "midnight-spruce", name: "Midnight spruce" },
    ],
  },
  sato: {
    name: "Sato",
    about: "Today's design, with larger text and a reservation in steps.",
    // Until #1142 (every refusal) and #1143 (the other pages) are done.
    unfinished: true,
    themes: [{ key: "forest-harvest", name: "Forest harvest" }],
  },
} as const satisfies Record<string, LookDefinition>;
