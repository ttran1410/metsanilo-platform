import Link from "next/link";
import type { Look } from "../look";
import { ContactCard } from "./contact";
import { Footer, Frame } from "./frame";

const words = {
  fi: { title: "Sivua ei löytynyt", text: "Osoite on voinut muuttua. Etusivulta löydät ämpärit ja vapaat päivät.", home: "Takaisin etusivulle" },
  en: { title: "We could not find that page", text: "The address may have changed. The home page has the buckets and the free days.", home: "Back to the home page" },
};

/** Outside the Finnish and English shop it speaks Finnish, as the shop's own address does. */
export const NotFoundPage: Look["NotFoundPage"] = ({ theme, locale = "fi", shop, today }) => {
  const t = words[locale];
  const page = <main className="sato-width sato-not-found">
    <h1>{t.title}</h1>
    <p>{t.text}</p>
    <Link className="sato-button" href={`/${locale}`} prefetch={false}>{t.home}</Link>
    {shop && <ContactCard locale={locale} contact={{ phone: shop.contactPhone, email: shop.contactEmail }} about="reserving" />}
  </main>;
  // Without the shop there is no menu to show and nobody to call.
  return shop && today ? <Frame {...{ shop, locale, theme }}>{page}<Footer {...{ shop, locale, today }} /></Frame> : <div className="sato" data-theme={theme}>{page}</div>;
};
