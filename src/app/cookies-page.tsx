import Link from "next/link";
import { formatPhone } from "@/domain/phone-number";
import type { StorefrontThemeKey } from "@/domain/storefront-looks";
import { BROWSER_STORAGE } from "@/lib/browser-storage";
import type { Locale } from "@/lib/format";
import type { LegalParts } from "./[locale]/_looks/look";
import type { ShopInfo } from "./[locale]/_shop/load";

/** Change it together with the text or `BROWSER_STORAGE`. */
const UPDATED = "2026-12-31";

/** What the shop stores in a browser (#1251). It says "no cookies" for customers, which holds while `BROWSER_STORAGE` has nothing for them. */
export function CookiesPage({ locale, theme, legal: { Page: LegalPage, Section: LegalSection, linkClass: legalLink, noteClass, quietClass }, shop, today, countsVisits }: { locale: Locale; theme: StorefrontThemeKey; /** From the look. */ legal: LegalParts; shop?: ShopInfo; today?: string; countsVisits?: boolean }) {
  const phone = shop?.contactPhone;
  const fi = locale === "fi";
  const privacy = fi ? { href: "/fi/tietosuoja", label: "Tietosuojaseloste" } : { href: "/en/privacy", label: "Privacy notice" };
  return (
    <LegalPage locale={locale} theme={theme} shop={shop} today={today} title={fi ? "Evästeet" : "Cookies"} updated={UPDATED} switchHref={fi ? "/en/cookies" : "/fi/evasteet"} other={privacy}>
      <div className={noteClass}>
        <h2 className="text-xl font-bold">{fi ? "Kauppa ei tallenna laitteellesi evästeitä" : "The shop stores no cookies on your device"}</h2>
        <p>{fi ? "Se ei tallenna selaimeesi muutakaan. Voit katsella ja varata marjoja rauhassa. Emme seuraa sinua emmekä käytä mainosevästeitä." : "It stores nothing else in your browser either. You can look around and reserve berries in peace. We do not track you, and we use no advertising cookies."}</p>
      </div>
      {countsVisits && <LegalSection heading={fi ? "Laskemme sivujen avaukset" : "We count page openings"}>
        <p>{fi ? "Laskemme, montako kertaa sivumme avataan, mistä niille tullaan, esimerkiksi Facebookista, ja mitä marjaa varauslinkki koskee. Emme tallenna mitään laitteellesi emmekä tiedä, kuka sivun avasi." : "We count how many times our pages are opened, where visits come from, for example Facebook, and which berry a reservation link is for. We store nothing on your device and do not know who opened the page."}</p>
      </LegalSection>}
      <LegalSection heading={fi ? "Kun avaat sivun" : "When you open a page"}>
        <p>{fi ? "Sivuston palvelin näkee laitteesi IP-osoitteen, jotta sivu voidaan lähettää sinulle. Lue lisää:" : "The site’s server sees the IP address of your device, so it can send you the page. Read more:"} <Link className={legalLink} href={privacy.href}>{privacy.label}</Link></p>
      </LegalSection>
      <LegalSection heading="WhatsApp">
        <p>{fi ? "WhatsApp on eri palvelu, ja sillä on omat evästeensä. Voit aina myös soittaa." : "WhatsApp is a separate service with its own cookies. You can always call instead."}</p>
      </LegalSection>
      <LegalSection heading={fi ? "Henkilökunta" : "Staff"}>
        <p>{fi ? "Kun henkilökunta kirjautuu ylläpitoon, selain tallentaa kirjautumisen evästeisiin ja muistaa muutaman asetuksen. Tämä ei koske asiakkaita." : "When staff sign in to the admin, the browser remembers the sign-in with cookies, and a few settings. This does not concern customers."}</p>
        <details>
          <summary className={`${legalLink} w-fit cursor-pointer py-2`}>{fi ? "Mitä henkilökunnan selaimeen tallennetaan" : "What is stored in the browsers of staff"}</summary>
          <ul className="mt-2 space-y-4">
            {BROWSER_STORAGE.map(({ key, kind, purpose, time }) => (
              <li key={key}>
                <strong>{purpose[locale]}</strong>
                <span className="block">{kind === "cookie" ? (fi ? "Eväste" : "Cookie") : fi ? "Selaimen muisti" : "Browser storage"}: <span className="wrap-anywhere">{key}</span></span>
                <span className={`block ${quietClass}`}>{time[locale]}</span>
              </li>
            ))}
          </ul>
        </details>
      </LegalSection>
      {phone && <LegalSection heading={fi ? "Kysyttävää?" : "Questions?"}>
        <p>{fi ? "Soita meille:" : "Call us:"} <a className={`${legalLink} whitespace-nowrap`} href={`tel:${phone}`}>{formatPhone(phone)}</a></p>
      </LegalSection>}
    </LegalPage>
  );
}
