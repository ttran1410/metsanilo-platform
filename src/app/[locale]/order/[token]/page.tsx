import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadOrderPage, pageLocale } from "../../_shop/load";
import { OrderPage } from "../../_shop/order-page";
import { orderWords } from "../../_shop/order-words";
import { showLook } from "../../_looks/show-look";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ locale: string; token: string }> };

/** The same for every link, so nobody learns from it whether a link works. A preview in a message shows only the shop's name. `next.config.ts` sends the same rules as headers. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const name = { title: "METSÄNILO" };
  return {
    title: `${orderWords[pageLocale((await params).locale)].pageTitle} | METSÄNILO`, description: null, alternates: null, openGraph: name, twitter: { ...name, card: "summary" },
    robots: { index: false, follow: false }, referrer: "no-referrer",
  };
}

/** The customer's private link to one order (#1218). A link that does not work is a page of its own, with the shop's phone number. Never counted as a visit. */
export default async function OrderLinkPage({ params }: Params) {
  const { locale, token } = await params;
  const data = await loadOrderPage(pageLocale(locale), token);
  if (!data) notFound();
  const otherLanguage = `/${data.locale === "fi" ? "en" : "fi"}/order/${encodeURIComponent(token)}`;
  return showLook(data.shop, ({ order: { Page, parts } }, theme) => <Page locale={data.locale} shop={data.shop} today={data.today} theme={theme} otherLanguage={otherLanguage}><OrderPage key={token} {...data} parts={parts} /></Page>, { opening: null });
}
