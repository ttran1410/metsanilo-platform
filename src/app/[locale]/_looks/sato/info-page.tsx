import Link from "next/link";
import type { Locale } from "@/lib/format";
import { howToPayText, paymentNames } from "../../_shop/reservation-words";
import type { InfoData } from "../../_shop/load";
import type { Look } from "../look";
import { ContactButtons, ContactCard } from "./contact";
import { Page } from "./frame";

const howWords = {
  fi: {
    label: "Näin se toimii", title: "Miten varaus toimii", intro: "Metsänilo yhdistää Satakunnan metsien puhtaan sadon helppoon paikalliseen toimitukseen.",
    noPrepayment: "Ei ennakkomaksua", payLater: "Maksat vasta kun saat marjat noudon tai toimituksen yhteydessä.",
    steps: [["Valitse marjat ja varaa", "Valitse marja, pakkauskoko ja nouto tai kotiinkuljetus."], ["Saat vahvistusviestin", "Vahvistamme varauksesi WhatsAppilla, tekstiviestillä tai puhelimitse."], ["Poimimme ja puhdistamme", "Oma poimijatiimimme poimii, puhdistaa ja pakkaa marjat saman päivän aikana."], ["Nouda ja maksa", "Nouda sovittuna aikana tai vastaanota toimitus. Maksat vasta kun saat marjat."]],
    questions: "Usein kysyttyä", pay: "Miten voin maksaa?", whenPaid: "Kun saat marjat",
    others: [["Mitä jos sää muuttaa poimintaa?", "Ilmoitamme mahdollisesta päivämäärän muutoksesta viestillä."], ["Miten perun varauksen?", "Soita tai laita viesti. Kerro varausnumero, nimesi ja puhelinnumerosi."]],
    ready: "Valmis nauttimaan tuoreesta sadosta?", readyText: "Varaa marjat ennen kuin päivän satokapasiteetti täyttyy.", reserve: "Varaa marjoja",
  },
  en: {
    label: "Simple steps", title: "How ordering works", intro: "METSÄNILO connects fresh forest berries with smooth local delivery in Satakunta.",
    noPrepayment: "No prepayment", payLater: "You pay when you receive your berries at pickup or delivery.",
    steps: [["Select berries & reserve", "Choose your berries, package size and pickup or local delivery."], ["Get a confirmation message", "We confirm your reservation by WhatsApp, SMS or phone."], ["Picked and cleaned the same day", "Our own picking team picks, cleans and packs the berries on the same day."], ["Pickup and payment", "Collect your berries or receive delivery. Pay when you receive them."]],
    questions: "Common questions", pay: "How can I pay?", whenPaid: "When you get the berries",
    others: [["What if weather changes the harvest?", "We will message you if the fulfillment date needs to change."], ["How do I cancel?", "Call or send a message. Tell us your reservation number, name and phone number."]],
    ready: "Ready to enjoy fresh wild berries?", readyText: "Reserve your berries before daily harvest capacity is full.", reserve: "Reserve berries",
  },
} satisfies Record<Locale, unknown>;

const aboutWords = {
  fi: {
    label: "Meidän tarinamme", title: "METSÄNILO — Satakunnan luonto & sato", quote: "METSÄNILO syntyi halusta tuoda Satakunnan metsien tuoreet marjat suoraan pöytään — saman päivän aikana poimittuina ja toimitettuina.",
    text: "Oma poimijatiimimme lähtee joka päivä Satakunnan metsiin. Poimimme marjat, puhdistamme ja pakkaamme ne huolellisesti ja toimitamme ne saman päivän aikana, jotta tuoreus säilyy matkalla metsästä asiakkaalle.",
    values: [["100 % kotimainen", "Poimimme marjat Satakunnan lähimetsistä ja toimitamme ne saman päivän aikana."], ["Valmiiksi perattu", "Marjat puhdistetaan ja tarkistetaan käsin lehtien ja roskien poistamiseksi, valmiina tuoreena tai pakkaseen."], ["Rehti ja luotettava", "Hinnat ovat selkeät ja maksat vasta noudon tai toimituksen yhteydessä."]],
    help: "Tarvitsetko apua?", byPhone: ["Varaa mieluummin puhelimella tai viestillä", "Voit ottaa meihin yhteyttä puhelimitse, tekstiviestillä tai WhatsAppilla."], byEmail: ["Varaa mieluummin sähköpostilla", "Voit ottaa meihin yhteyttä sähköpostilla."],
  },
  en: {
    label: "Our story", title: "METSÄNILO — Satakunnan nature & harvest", quote: "METSÄNILO was born from a desire to bring fresh berries from Satakunta’s forests straight to the table — picked and delivered on the very same day.",
    text: "Our own picking team heads into the forests of Satakunta every day. We pick, carefully clean and pack the berries, then deliver them on the same day so they stay fresh from the forest to your home.",
    values: [["100% Finnish harvest", "We pick from local forests in Satakunta and deliver on the same day."], ["Ready and cleaned", "Berries are cleaned and hand inspected, ready to enjoy fresh or freeze."], ["Fair and reliable", "Prices are clear and payment is made when you receive your berries."]],
    help: "Need a hand?", byPhone: ["Rather reserve by phone or message?", "Contact us by phone, SMS or WhatsApp."], byEmail: ["Rather reserve by email?", "Contact us by email."],
  },
} satisfies Record<Locale, unknown>;

const contactOf = (shop: InfoData["shop"]) => ({ phone: shop?.contactPhone ?? "", email: shop?.contactEmail ?? "" });

function Intro({ label, title, text }: { label: string; title: string; text?: string }) {
  return <div className="sato-width sato-intro"><p className="sato-label">{label}</p><h1>{title}</h1>{text && <p className="sato-lead">{text}</p>}</div>;
}

function HowToReserve({ locale, shop, paymentMethods }: InfoData) {
  const t = howWords[locale];
  const names = paymentNames(paymentMethods, locale);
  const answers = [[t.pay, names ? `${t.whenPaid}: ${names}.` : t.payLater], ...t.others];
  return <main>
    <Intro label={t.label} title={t.title} text={t.intro} />
    <div className="sato-width sato-info">
      <div className="sato-box"><strong>{t.noPrepayment}</strong><p>{t.payLater} {howToPayText(paymentMethods, locale)}</p></div>
      <ol className="sato-numbered">{t.steps.map(([title, text], index) => <li key={title} className="sato-card"><span aria-hidden="true">{index + 1}</span><h2>{title}</h2><p>{text}</p></li>)}</ol>
      <section className="sato-questions"><h2>{t.questions}</h2>{answers.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</section>
      <section className="sato-ready"><h2>{t.ready}</h2><p>{t.readyText}</p><Link className="sato-button" href={`/${locale}/reserve`} prefetch={false}>{t.reserve}</Link></section>
      <ContactCard locale={locale} contact={contactOf(shop)} about="reserving" />
    </div>
  </main>;
}

function AboutUs({ locale, shop }: InfoData) {
  const t = aboutWords[locale];
  const contact = contactOf(shop);
  const [title, text] = contact.phone ? t.byPhone : t.byEmail;
  return <main>
    <Intro label={t.label} title={t.title} />
    <div className="sato-width sato-info">
      <div className="sato-card sato-story">
        <p className="sato-quote">“{t.quote}”</p>
        <p>{t.text}</p>
        <ul>{t.values.map(([name, about]) => <li key={name} className="sato-box"><h2>{name}</h2><p>{about}</p></li>)}</ul>
      </div>
      {(contact.phone || contact.email) && <section className="sato-box sato-help-box"><p className="sato-label">{t.help}</p><h2>{title}</h2><p>{text}</p><ContactButtons locale={locale} {...contact} /></section>}
    </div>
  </main>;
}

/** The words of today's shop, with the ways to pay from Settings and how to cancel (#1143). */
export const InfoPage: Look["InfoPage"] = ({ kind, theme, ...info }) => {
  const { locale, shop, today } = info;
  return <Page {...{ shop, today, locale, theme }} current={kind === "about" ? "about" : "how"}>{kind === "about" ? <AboutUs {...info} /> : <HowToReserve {...info} />}</Page>;
};
