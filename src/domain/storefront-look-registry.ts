type LookDefinition = {
  name: string;
  /** One line for the list of looks in the admin. */
  about?: string;
  /** The first one is the default. Names say what staff and the try-out bar read. */
  themes: readonly [{ key: string; name: string }, ...{ key: string; name: string }[]];
};

/**
 * Every finished look with its own themes. A look that is not finished does not belong here, because staff can choose
 * whatever is on this list. `classic` is the shop before the redesign: never offered as a look, always the way back.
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
} as const satisfies Record<string, LookDefinition>;
