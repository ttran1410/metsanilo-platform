import type { Locale } from "@/lib/format";

/** Around the reviews that staff chose for the home page (#1506): the title, the line under it, and the button to all of them. Every look says the same, so nobody thinks these are all the reviews. */
export const highlightWords = {
  fi: { title: "Asiakkaiden arvosteluja", picked: "Valitsimme nämä itse", all: "Katso kaikki arvostelut" },
  en: { title: "Customer reviews", picked: "Picked by us", all: "See all reviews" },
} satisfies Record<Locale, unknown>;
