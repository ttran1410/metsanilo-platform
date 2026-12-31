import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPickerOwnPage, pageLocale } from "../../_shop/load";
import { PickerOwnPage, PickerOwnRefusal } from "../../_shop/picker-own-page";
import { pickerOwnPath, pickerOwnWords } from "../../_shop/picker-words";
import { showLook } from "../../_looks/show-look";

type Params = { params: Promise<{ locale: string; token: string }> };

/**
 * No name and no secret in the title or the preview of a shared link. Never listed by search engines, and the address is
 * never sent on to another site. `next.config.ts` sends the same as headers, and keeps caches from storing the page.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const title = `${pickerOwnWords[pageLocale((await params).locale)].title} | METSÄNILO`;
  return { title, robots: { index: false, follow: false }, referrer: "no-referrer", openGraph: { title }, twitter: { title } };
}

/**
 * The picker's own page (#1190), from the private link. Every link that does not work shows the same page, with 200 and
 * noindex: Next's 404 would draw the shop's "page not found", which says nothing to the picker (docs/architecture/system.md).
 * Not counted in visits, and no cookie.
 */
export default async function PickerOwnRoute({ params }: Params) {
  const { locale: value, token } = await params;
  const locale = pageLocale(value);
  const data = await loadPickerOwnPage(locale, token);
  if (!data) notFound();
  const { shop, today, page, tooMany } = data;
  return showLook(shop, ({ picker: { OwnPage, parts } }, theme) => <OwnPage locale={locale} shop={shop} today={today} theme={theme} otherLanguage={pickerOwnPath(locale === "fi" ? "en" : "fi", token)}>
    {page ? <PickerOwnPage locale={locale} shop={shop} link={token} initial={page} parts={parts} /> : <PickerOwnRefusal kind={tooMany ? "too many" : "dead"} shop={shop} locale={locale} parts={parts} />}
  </OwnPage>, { opening: null });
}
