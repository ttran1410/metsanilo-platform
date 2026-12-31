import Image from "next/image";
import { formatLitres, type Locale } from "@/lib/format";
import { photosOf } from "../../_shop/catalog";
import { reservationWords, shortDay } from "../../_shop/reservation-words";
import type { Look } from "../look";
import { BerryCard } from "./berry-card";
import { ContactCard, PausedNote, SeasonOverNote } from "./contact";
import { Footer, Frame } from "./frame";
import { Reviews } from "./reviews";

const words = {
  fi: {
    area: "Satakunnan luonnonmarjat", title: "Tuoreita metsämarjoja suoraan poimijalta", intro: (place: string) => `Tilaa puhdistetut 100 % suomalaiset metsämustikat ja puolukat. Nouto: ${place}. Kotiintoimitus Satakunnan alueella.`,
    finnish: "Kotimaista", nextPickup: "Seuraava nouto", noDay: "Ei noutopäivää saatavilla", payLater: "Maksu noudettaessa tai toimitettaessa", reserve: "Varaa marjoja", explore: "Katso valikoima",
    seal: ["Kauden", "SATO"], ready: "Puhdistettu ja valmis pakastettavaksi", picked: "Poimittu", daily: "Päivittäin", pickup: "Nouto", left: "Jäljellä",
    promises: ["Suoraan Satakunnan metsistä", "Poimittu ja toimitettu samana päivänä", "Ei ennakkomaksua"], photo: "Tuoreita puhdistettuja metsämarjoja Satakunnasta",
    harvest: "Tämän hetken sato", choose: "Valitse omasi", chooseText: "Saatavuus päivittyy varauksien mukaan. Valitse sopiva pakkaus ja tarkista vapaa noutopäivä.", needMore: "Tarvitsetko enemmän? Lisää ämpäreitä seuraavassa vaiheessa.",
    sold: "Mitä myimme", pausedChoose: "Marjat ja hinnat", pausedText: "Tästä näet marjat ja hinnat. Verkossa ei voi juuri nyt varata.",
    how: "Näin varaat", steps: [["Valitse ämpäri ja päivä", "Näet heti, mitkä päivät ovat vapaana."], ["Jätä nimi ja puhelinnumero", "Et tarvitse tiliä etkä maksa etukäteen."], ["Saat vahvistuksen meiltä", "Otamme yhteyttä ja kerromme noudosta."]],
  },
  en: {
    area: "Satakunta wild berries", title: "Fresh wild berries straight from the picker", intro: (place: string) => `Order cleaned, 100% Finnish wild blueberries and lingonberries. Pickup: ${place}. Home delivery in Satakunta.`,
    finnish: "Finnish", nextPickup: "Next pickup", noDay: "No pickup date available", payLater: "Pay at pickup or delivery", reserve: "Reserve berries", explore: "Explore harvest",
    seal: ["Seasonal", "HARVEST"], ready: "Cleaned and ready for freezing", picked: "Harvested", daily: "Every day", pickup: "Pickup", left: "Left",
    promises: ["Direct from Satakunta forests", "Picked and delivered the same day", "No prepayment"], photo: "Fresh cleaned wild berries from Satakunta",
    harvest: "This season’s harvest", choose: "Choose yours", chooseText: "Availability updates as reservations arrive. Choose a package and check the available pickup dates.", needMore: "Need more? Add buckets in the next step.",
    sold: "What we sold", pausedChoose: "Berries and prices", pausedText: "Here are our berries and prices. You cannot reserve online right now.",
    how: "How to reserve", steps: [["Choose a bucket and a day", "You see at once which days are free."], ["Leave your name and number", "No account and no payment in advance."], ["We confirm it", "We contact you and tell you about the pickup."]],
  },
} satisfies Record<Locale, unknown>;

export const HomePage: Look["HomePage"] = ({ locale, theme, shop, today, paused, seasonOver, products, nextBucketDay: next, pickupName, highlights, waitingList }) => {
  const t = words[locale];
  /** Nothing can be reserved online, so nothing leads to the reservation. */
  const over = seasonOver && !paused;
  const shut = paused || over;
  /** After a season there can be no berry left to show. */
  const catalog = !over || products.length > 0;
  const contact = { phone: shop.contactPhone, email: shop.contactEmail };
  const photo = products.flatMap((product) => product.media).find((image) => image.isPrimary) ?? products.map((product) => photosOf(product).large).find(Boolean);
  const day = next && shortDay(next.date, locale);
  const litres = next && `${formatLitres(next.remainingMl, locale)}\u00a0l`;
  return <Frame shop={shop} locale={locale} theme={theme} current="home">
    <main>
      {shut && <section className="sato-top-note"><div className="sato-width">{paused ? <PausedNote {...{ locale, contact }} /> : <SeasonOverNote {...{ locale, contact }} />}</div></section>}
      <section className="sato-hero" aria-labelledby="hero-title">
        <div className="sato-hero-text">
          <p className="sato-label sato-computer">{t.area}</p>
          <h1 id="hero-title">{t.title}</h1>
          <p>{t.intro(pickupName)}</p>
          {!shut && <p className="sato-next sato-phone">{t.nextPickup}: {next ? <><strong>{day}, {pickupName}</strong><br /><strong>{litres}</strong> {t.left.toLowerCase()}</> : <strong>{t.noDay}</strong>}</p>}
          <ul className="sato-chips sato-computer">
            <li><i>100%</i> <strong>{t.finnish}</strong></li>
            {!shut && <li className="sato-chip-on">{t.nextPickup}: <strong>{day ?? t.noDay}</strong></li>}
            {litres && <li className="sato-chip-on"><strong>{litres}</strong> {t.left.toLowerCase()}</li>}
            <li>{t.payLater}</li>
          </ul>
          <div className="sato-hero-actions">
            {!shut && <a className="sato-button" href="#catalog">{t.reserve}</a>}
            {catalog && <a className="sato-hero-link sato-computer" href="#catalog">{t.explore}</a>}
          </div>
        </div>
        <div className="sato-hero-photo">
          {photo && <Image src={photo.url} alt={photo.alt || t.photo} width={1200} height={900} priority unoptimized />}
          <div className="sato-seal sato-computer" aria-hidden="true"><span>{t.seal[0]}</span><strong>{t.seal[1]}</strong><span>{today.slice(0, 4)}</span></div>
          <div className="sato-strip sato-computer">
            <p>{t.ready}</p>
            <ul><li>{t.picked}: <strong>{t.daily}</strong></li>{day && <li>{t.pickup}: <strong>{day}</strong></li>}{litres && <li>{t.left}: <strong>{litres}</strong></li>}</ul>
          </div>
        </div>
      </section>

      <section className="sato-promises"><ul className="sato-width">{t.promises.map((promise) => <li key={promise}>{promise}</li>)}</ul></section>

      {catalog && <section className="sato-width sato-catalog" id="catalog" aria-labelledby="catalog-title">
        {!over && <p className="sato-label">{t.harvest}</p>}
        <h2 id="catalog-title">{paused ? t.pausedChoose : over ? t.sold : t.choose}</h2>
        {products.length > 0 ? <>
          {!over && <p className="sato-lead">{paused ? t.pausedText : t.chooseText}</p>}
          <ul className="sato-berries">{products.map((product) => <BerryCard key={product.id} {...{ product: over ? { ...product, availableFrom: undefined, seasonEnded: true } : product, locale, today, paused, contact, waitingList: waitingList && !over }} />)}</ul>
          {!shut && <p className="sato-lead">{t.needMore}</p>}
        </> : <p className="sato-lead">{reservationWords[locale].noDays}</p>}
        {!over && <ContactCard locale={locale} contact={contact} about="reserving" />}
      </section>}

      {!shut && <section className="sato-width sato-how" aria-labelledby="how-title">
        <h2 id="how-title">{t.how}</h2>
        <ol>{t.steps.map(([title, text], index) => <li key={title}><span aria-hidden="true">{index + 1}</span><div><strong>{title}</strong><p>{text}</p></div></li>)}</ol>
      </section>}

      {highlights && <Reviews locale={locale} {...highlights} />}
    </main>
    <Footer shop={shop} locale={locale} today={today} />
  </Frame>;
};
