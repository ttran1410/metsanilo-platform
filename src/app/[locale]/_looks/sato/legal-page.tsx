import { formatStorefrontDate } from "@/lib/format";
import type { LegalParts } from "../look";
import { Page as SatoPage } from "./frame";

/** The frame of the privacy notice and the Cookies page. The other one of the two is at the bottom of every page. */
const Page: LegalParts["Page"] = ({ title, updated, switchHref, contents, children, ...page }) => {
  const fi = page.locale === "fi";
  return <SatoPage {...page} otherLanguage={switchHref}><main className="sato-width sato-plain sato-legal-page">
    <h1>{title}</h1>
    <p className="sato-lead">{fi ? "Päivitetty" : "Updated"} {formatStorefrontDate(updated, page.locale)}</p>
    {contents && <nav className="sato-contents" aria-label={fi ? "Tällä sivulla" : "On this page"}>{contents.map(({ id, heading }) => <a key={id} href={`#${id}`}>{heading}</a>)}</nav>}
    <div className="sato-legal-text">{children}</div>
  </main></SatoPage>;
};

const Section: LegalParts["Section"] = ({ id, heading, children }) => <section id={id}><h2>{heading}</h2>{children}</section>;

export const legal: LegalParts = { Page, Section, linkClass: "sato-text-link", noteClass: "sato-note", quietClass: "sato-lead" };
