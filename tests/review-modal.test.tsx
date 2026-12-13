import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReviewModal } from "@/app/[locale]/reviews/review-modal";

it.each(["en", "fi"] as const)("keeps the %s review dialog scrollable within the overlay", (locale) => {
  const html = renderToStaticMarkup(<ReviewModal locale={locale} isOpen onClose={() => {}} />);
  const dialog = html.match(/<div [^>]*role="dialog"[^>]*>/)?.[0];
  expect(dialog).toContain("max-h-full");
  expect(dialog).toContain("overflow-y-auto");
});
