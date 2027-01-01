import Link from "next/link";
import { formatLitres, formatStorefrontDate, type Locale } from "@/lib/format";
import { availabilityStatus, canOrderVolume, canTakeSeveral, canWaitForBerry, isBestPrice, isFull, newDaysOffer, packageSizes, photosOf, type HomeProduct } from "../../_shop/catalog";
import { newDaysLabel, waitingWords } from "../../_shop/waiting-words";
import { price, pricePerLitre, reservationWords } from "../../_shop/reservation-words";
import { Photos } from "./photos";

const words = {
  fi: {
    kind: "Metsämarja", available: "Saatavilla", full: "Täynnä", fullText: "Kaikki päivät on varattu. Uusia päiviä tulee sadon mukaan.", coming: "Tulossa", comingText: "Uusia päiviä tulee sadon mukaan.", starts: (day: string) => `Sato alkaa ${day}`,
    ask: "Kysy meiltä", askText: "Tätä myymme vain sopimuksen mukaan.", message: "Lähetä viesti", ended: "Kausi päättynyt", paused: "Varaukset tauolla", reserve: "Varaa", clean: "Pakattu puhtaisiin elintarvikekäyttöön hyväksyttyihin pakkauksiin.",
  },
  en: {
    kind: "Wild berry", available: "Available", full: "Full", fullText: "Every day is reserved. New days come with the harvest.", coming: "Coming", comingText: "New days come with the harvest.", starts: (day: string) => `The harvest starts ${day}`,
    ask: "Ask us", askText: "We sell this only by agreement.", message: "Send a message", ended: "Season ended", paused: "Reservations paused", reserve: "Reserve", clean: "Packed in clean, food-safe containers.",
  },
} satisfies Record<Locale, unknown>;

type Size = HomeProduct["packages"][number];

/** A berry on the front page: its photo, its state, the main size as a button and the smaller ones as links. */
export function BerryCard({ product, locale, today, paused, contact, waitingList = false }: { product: HomeProduct; locale: Locale; today: string; paused: boolean; contact: { phone: string; email: string }; /** "Waiting list" is on, and the shop is not paused (#1196). */ waitingList?: boolean }) {
  const t = words[locale];
  const shared = reservationWords[locale];
  const { status, from } = availabilityStatus(product, today, paused);
  const { main, smaller } = packageSizes(product);
  const starts = from ? t.starts(formatStorefrontDate(from, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "short" })) : "";
  const state = {
    available: { badge: t.available, text: "" },
    paused: { badge: t.paused, text: "" },
    ask: { badge: t.ask, text: t.askText },
    upcoming: { badge: t.coming, text: "" },
    batches_updating: isFull(product) ? { badge: t.full, text: t.fullText } : { badge: t.coming, text: t.comingText },
    season_ended: { badge: t.ended, text: "" },
  }[status];
  const askHref = contact.phone ? `sms:${contact.phone}` : contact.email ? `mailto:${contact.email}` : "";
  const showsSizes = status === "available" || status === "paused";
  const isFree = (size: Size) => status === "available" && canOrderVolume(product, size.volumeMl);
  const address = (size: Size) => `/${locale}/reserve?product=${encodeURIComponent(product.id)}&package=${encodeURIComponent(size.id)}`;
  const litres = (size: Size) => `${formatLitres(size.volumeMl, locale)}\u00a0l`;

  /** Nothing of it can be reserved now, and its harvest goes on or comes (#1209). */
  const newDays = waitingList && (status === "upcoming" || status === "batches_updating") && product.reservable ? newDaysOffer(product) : undefined;

  const mainSize = main && <>
    <span className="sato-size-name"><strong>{litres(main)}</strong>{isBestPrice(product, main) && <em>{shared.bestPrice}</em>}<span>{canTakeSeveral(main) ? shared.severalNote : shared.oneNote}</span><span>{pricePerLitre(main, locale)}</span></span>
    <span className="sato-size-price">{price(main.priceCents, locale)}</span>
    {status === "available" && <span className="sato-size-action">{isFree(main) ? t.reserve : t.full}</span>}
  </>;

  return <li className={`sato-berry${status === "available" ? "" : " sato-berry-off"}`}>
    <Photos locale={locale} name={product.name} {...photosOf(product)} />
    <span className="sato-badge">{state.badge}</span>
    <div className="sato-berry-text">
      <p className="sato-label">{t.kind}</p>
      <h3>{product.name}</h3>
      {product.description?.trim() && <p className="sato-description">{product.description.trim()}</p>}
      {starts && <p className="sato-why">{starts}</p>}
      {state.text && <p className="sato-why">{state.text}</p>}
      {newDays && main && <Link className="sato-button sato-quiet sato-new-days" href={`${address(main)}&wait=new`} prefetch={false}><span className="sr-only">{product.name}: </span>{newDaysLabel(newDays, locale)}</Link>}
      {/* Every day is full, and one can be waited for: the reservation lets the customer press it (#1196). */}
      {waitingList && status === "batches_updating" && product.reservable && main && canWaitForBerry(product) && <Link className="sato-link" href={address(main)} prefetch={false}><span className="sr-only">{product.name}: </span>{waitingWords[locale].askBerry}</Link>}
      {status === "ask" && askHref && <a className="sato-link" href={askHref}>{t.message}</a>}
      {showsSizes && main && (isFree(main) ? <Link className="sato-size" href={address(main)} prefetch={false}><span className="sr-only">{product.name}, </span>{mainSize}</Link> : <div className="sato-size sato-size-off">{mainSize}</div>)}
      {showsSizes && smaller.length > 0 && <div className="sato-smaller"><p>{shared.smaller}</p><ul>{smaller.map((size) => {
        const text = `${litres(size)}, ${price(size.priceCents, locale)} (${pricePerLitre(size, locale)})`;
        return <li key={size.id}>{isFree(size) ? <Link className="sato-link" href={address(size)} prefetch={false}><span className="sr-only">{product.name}, </span>{text}</Link> : <span>{text}{status === "available" && `, ${shared.whyFull}`}</span>}</li>;
      })}</ul></div>}
      {status !== "season_ended" && <p className="sato-clean">{t.clean}</p>}
    </div>
  </li>;
}
