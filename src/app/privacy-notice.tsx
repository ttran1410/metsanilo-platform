import Link from "next/link";
import { ORDER_LINK_MONTHS } from "@/domain/order-link-values";
import { formatPhone } from "@/domain/phone-number";
import { CHAT_COUNTS_KEPT_MONTHS, CHAT_QUESTIONS_KEPT_DAYS, CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import { MESSAGES_KEPT_MONTHS } from "@/domain/inbox/inbox-values";
import { PURCHASE_KEPT_YEARS } from "@/domain/berry-purchase-values";
import { APPLICATION_KEPT_MONTHS, FORMER_TEAM_KEPT_MONTHS } from "@/domain/picker-values";
import { ARCHIVE_DAYS } from "@/domain/waiting-list-values";
import type { StorefrontThemeKey } from "@/domain/storefront-looks";
import type { Locale } from "@/lib/format";
import type { LegalParts } from "./[locale]/_looks/look";
import type { ShopInfo } from "./[locale]/_shop/load";

/** Only when Settings has no email: the notice must always say how to ask (#1519). */
const FALLBACK_EMAIL = "tranthanhtuan1410@gmail.com";

type Part = {
  /** The day the words of this part last changed. The page shows the newest one. */
  updated: string;
  /** One more paragraph while the shop counts visits (#1252). */
  whileCounting?: Record<Locale, string>;
  /** One more paragraph while customers can open the page of their order (#1218). Only then can staff ask for a review (#1219). */
  whileOrderPages?: Record<Locale, string>;
  /** A paragraph after the facts, always shown. */
  more?: Record<Locale, string>;
  text: Record<Locale, { heading: string; /** What we handle, why and how long, for a part about one use of data. */ facts?: { what: string; why: string; time: string }; paragraphs?: string[] }>;
};

/**
 * One part for each subject, so a new feature adds its own part and leaves the others alone (#1251). Every sentence
 * must be true for the shop as it is today: a feature that is not live has no part yet (#730).
 */
const parts: Part[] = [
  {
    updated: "2027-01-02",
    whileOrderPages: {
      fi: `Uudella varauksella on oma sivu, joka avataan yksityisellä linkillä. Myös vanhemmalla varauksella voi olla sellainen. Sivulla näkyvät etunimesi, sukunimesi ensimmäinen kirjain, marjat, päivä, noutopaikka, hinta, mitä on maksettu, varauksen vaiheet ja varausnumero. Osoitettasi sivulla ei näy. Voit myös pyytää sivulla varauksen perumista. Tallennamme, milloin pyysit sitä. Jokainen, jolla on linkki, voi avata sivun. Linkki lakkaa toimimasta ${ORDER_LINK_MONTHS} kuukautta sen jälkeen, kun varaus on päättynyt, kun teimme linkin tai kun viimeksi pyysimme arvostelua.`,
      en: `A new reservation has its own page, which opens with a private link. An older reservation can have one too. The page shows your first name, the first letter of your last name, the berries, the day, the pickup place, the price, what is paid, the steps of the reservation and the reservation number. It does not show your address. You can also ask on the page to cancel the reservation. We store when you asked. Anybody who has the link can open the page. The link stops working ${ORDER_LINK_MONTHS} months after the reservation has ended, after we made the link or after we last asked for a review.`,
    },
    text: {
      fi: {
        heading: "Varaukset",
        facts: {
          what: "Nimi, puhelinnumero tai Facebook-profiili ja varaus: marja, määrä, koko, päivä, kieli sekä nouto tai toimitus. Toimitukseen tarvitsemme osoitteen. Sähköposti ja viesti, jos annat ne. Lisäksi varauksen vaiheet, maksut, aiemmat varauksesi, milloin ja miten otimme sinuun yhteyttä, henkilökunnan muistiinpanot ja asiakasryhmä, esimerkiksi kanta-asiakas. Verkkolomakkeella ja keskustelussa tarvitsemme nimen ja puhelinnumeron, jotta voimme ottaa varauksen vastaan.",
          why: "Otamme varauksen vastaan, vahvistamme sen ja luovutamme marjat. Peruste on varaus, jonka pyydät meiltä. Tallennamme myös, kuka muutti varausta ja milloin. Sen peruste on oikeutettu etumme pitää varaukset luotettavina. Kirjanpidon peruste on laki.",
          time: `Nimen, yhteystiedot, osoitteen, viestin ja muistiinpanot ${PROFILE_KEPT_MONTHS} kuukautta viimeisen päättyneen varauksesi jälkeen. Pidempään vain, jos olemme olleet sinuun yhteydessä viimeisten ${CONTACT_CONFIRMATION_MONTHS} kuukauden aikana, laki vaatii sitä tai asia on vielä kesken. Myynnin tiedot, kuten päivän, marjat ja summan, niin kauan kuin kirjanpitolaki vaatii. Tieto siitä, kuka henkilökunnasta muutti varausta ja milloin, säilyy toistaiseksi.`,
        },
      },
      en: {
        heading: "Reservations",
        facts: {
          what: "Your name, phone number or Facebook profile, and the reservation: berry, amount, size, day, language, and pickup or delivery. For a delivery we need the address. Email and message, if you give them. Also the steps of the reservation, payments, your earlier reservations, when and how we contacted you, notes by staff and your customer group, such as regular customer. On the web form and in the chat we need your name and phone number to take the reservation.",
          why: "We receive the reservation, confirm it and hand over the berries. The basis is the reservation you ask us for. We also store who changed a reservation and when. The basis for that is our legitimate interest in keeping reservations reliable. The basis for accounting is the law.",
          time: `Your name, contact details, address, message and the notes for ${PROFILE_KEPT_MONTHS} months after your last finished reservation. Longer only if we have been in contact with you in the last ${CONTACT_CONFIRMATION_MONTHS} months, the law requires it or a matter is still open. Facts of the sale, such as the day, the berries and the sum, for as long as accounting law requires. The record of which staff member changed a reservation, and when, stays until further notice.`,
        },
      },
    },
  },
  {
    updated: "2026-12-31",
    text: {
      fi: {
        heading: "Tarjoukset",
        facts: {
          what: "Nimi, puhelinnumero ja tieto siitä, milloin ja miten annoit luvan.",
          why: "Lähetämme kausitarjouksia tekstiviestillä tai WhatsAppilla vain, jos annoit siihen luvan. Peruste on suostumuksesi. Voit perua luvan milloin vain: soita tai lähetä viesti. Se ei vaikuta varaukseesi.",
          time: "Lähetämme tarjouksia, kunnes perut luvan. Tieto luvasta ja sen perumisesta säilyy asiakastiedoissasi niin kauan kuin säilytämme niitä.",
        },
      },
      en: {
        heading: "Offers",
        facts: {
          what: "Your name, phone number, and when and how you gave permission.",
          why: "We send seasonal offers by text message or WhatsApp only if you gave permission. The basis is your consent. You can cancel it at any time: call or send a message. It does not change your reservation.",
          time: "We send offers until you cancel. The record of the permission and its cancellation stays in your customer details for as long as we keep them.",
        },
      },
    },
  },
  {
    // The owner accepted the paragraph about asking for a review on 2 January 2027 (#1519).
    updated: "2027-01-02",
    whileOrderPages: {
      fi: "Kun olet saanut marjat, voimme lähettää sinulle viestin ja kysyä, millainen kokemus oli. Käytämme siihen nimeäsi, yhteystietoasi ja varauksesi tietoja, ja tallennamme, milloin kysyimme. Peruste on oikeutettu etumme kuulla, miten onnistuimme. Voit vapaasti jättää vastaamatta. Jos et halua tällaista viestiä, kerro meille.",
      en: "After you have received the berries, we may send you a message and ask how it was. For this we use your name, contact detail and reservation details, and we store when we asked. The basis is our legitimate interest in hearing how we did. You are free not to answer. If you do not want such a message, tell us.",
    },
    text: {
      fi: {
        heading: "Arvostelut",
        facts: {
          what: "Tähdet ja teksti, myös silloin kun lähetit arvostelun meille viestinä. Nimi tai nimimerkki, jos annat sen. Puhelinnumero, sähköposti, varausnumero tai Facebook-tunnus, jos annat sellaisen. Niitä emme julkaise.",
          why: "Julkaisemme arvostelun tällä sivustolla, kun henkilökunta on tarkistanut sen. Puhelinnumerosta tai muusta tunnisteesta näemme, oletko ostanut meiltä. Jos olet, yhdistämme arvostelun varaukseesi tai asiakastietoihisi. Peruste on suostumuksesi.",
          time: "Toistaiseksi. Voit milloin vain pyytää, että piilotamme nimesi tai poistamme koko arvostelun. Kun poistamme asiakastietosi, poistamme nimesi ja yhteystietosi myös arvosteluista, jotka on yhdistetty sinuun.",
        },
      },
      en: {
        heading: "Reviews",
        facts: {
          what: "The stars and the text, also when you sent us the review in a message. A name or nickname, if you give one. A phone number, email, reservation number or Facebook username, if you give one. We do not publish those.",
          why: "We publish the review on this site after staff have checked it. The phone number or other detail shows us whether you bought from us. If you did, we link the review to your reservation or customer details. The basis is your consent.",
          time: "Until further notice. You can ask us at any time to hide your name or delete the whole review. When we delete your customer details, we also remove your name and contact details from the reviews that are linked to you.",
        },
      },
    },
  },
  {
    // The waiting list (#1195, #1196) and its link to the chat (#1207, `ownConversation` in src/domain/inbox/visitor.ts). The owner accepted these words, and the request-count paragraph below, on 31 December 2026. Shown also while the shop's button is off, because staff add people who call. The time is
    // `ARCHIVE_DAYS` after the place moves to the Archive; the cleanup deletes it when staff next open the dashboard or the list.
    updated: "2026-12-31",
    text: {
      fi: {
        heading: "Odotuslista",
        facts: {
          what: "Nimi, puhelinnumero ja toiveesi: marja, koko, määrä, päivä ja kieli. Lisäksi milloin ja miten otimme sinuun yhteyttä, ehdotimmeko toista päivää ja vastasitko. Jos olet kirjoittanut henkilökunnallemme verkkosivun keskustelussa, tallennamme myös, kuuluvatko jonopaikka ja keskustelu samalle henkilölle.",
          why: "Kerromme sinulle, jos toivomasi päivä vapautuu, tai ehdotamme toista päivää. Peruste on pyyntösi. Jos vastaat kyllä, teemme varauksen, ja sen tiedot säilyvät kuten muidenkin varausten. Tallennamme myös, kuka henkilökunnasta muutti jonopaikkaa ja milloin, ilman nimeäsi ja puhelinnumeroasi. Sen peruste on oikeutettu etumme pitää tiedot luotettavina. Yhdistämme jonopaikan ja keskustelun automaattisesti, kun liityt jonoon samalla laitteella ja samalla puhelinnumerolla. Jos vain numero on sama, henkilökunta tarkistaa ensin, oletko sama henkilö. Silloin voimme kertoa vapautuneesta päivästä myös keskustelussa.",
          time: `Jos valitsit päivän, poistamme tiedot ${ARCHIVE_DAYS} päivän kuluttua siitä, kun paikkasi jonossa päättyi, tai pian sen jälkeen. Paikka päättyy, kun teemme varauksen, poistamme sinut jonosta tai toivomasi päivä menee ohi. Voit myös pyytää viestiä ilman tiettyä päivää. Jos marjoja riittää sinulle, voimme ehdottaa päivää. Poistamme tällaisen pyynnön tiedot, kun tämän marjan kausi päättyy tai kun jonopaikkasi arkistoinnista on kulunut ${ARCHIVE_DAYS} päivää, sen mukaan kumpi tulee ensin, tai pian sen jälkeen. Arkistoimme paikkasi, kun teemme varauksen tai poistamme sinut jonosta. Voit pyytää poistoa milloin vain. Tieto siitä, kuka henkilökunnasta muutti jonopaikkaa ja milloin, säilyy toistaiseksi. Varmuuskopiossa poistetut tiedot voivat säilyä vielä jonkin aikaa, kunnes tuhoamme varmuuskopion. Keskustelussa lähettämämme viesti säilyy kuten muutkin viestit, ${MESSAGES_KEPT_MONTHS} kuukautta.`,
        },
      },
      en: {
        heading: "Waiting list",
        facts: {
          what: "Your name, phone number and your wish: berry, size, amount, day and language. Also when and how we contacted you, whether we suggested another day and whether you answered. If you have written to our staff in the chat on the website, we also store whether the place in line and the conversation belong to the same person.",
          why: "We tell you if the day you wanted frees up, or suggest another day. The basis is your request. If you answer yes, we make a reservation, and its details are kept like those of any reservation. We also store which staff member changed your place in line and when, without your name and phone number. The basis for that is our legitimate interest in keeping the data reliable. We link your place in line and the conversation automatically when you join on the same device with the same phone number. If only the number is the same, our staff first check that you are the same person. We can then also tell you in the chat that a day has freed up.",
          time: `If you chose a day, we delete the details ${ARCHIVE_DAYS} days after your place in line ended, or soon after. It ends when we make a reservation, take you off the list, or the day you wanted passes. You can also ask for a message without choosing a day. If we have enough berries for you, we may suggest a day. We delete the details of that request when this berry’s season ends or ${ARCHIVE_DAYS} days after your place is archived, whichever comes first, or soon after. We archive your place when we make a reservation or take you off the list. You can ask us to delete them at any time. The record of which staff member changed your place in line, and when, stays until further notice. A backup may keep deleted details for some time, until we destroy the backup. A message we send in the chat is kept like other messages, for ${MESSAGES_KEPT_MONTHS} months.`,
        },
      },
    },
  },
  {
    // Pickers (#1187, #1186, #1189, #1190). The times are the rules of `findOldPickers` in src/domain/pickers.ts. The three sentences about the form, the trips and answers (#1189), and the private link and the last trip (#1190) were accepted by the owner on 31 December 2026, and so were the sentences about bought berries, the years they are kept (`findOldPurchases` in src/domain/berry-purchases.ts) and the accountant (#1191). Shown also when the page about pickers is off.
    updated: "2026-12-31",
    text: {
      fi: {
        heading: "Poimijat",
        facts: {
          what: "Nimi, puhelinnumero, paikkakunta, milloin voit poimia, onko sinulla auto ja oletko poiminut ennen. Lomakkeelta tallennamme myös kielen ja viestin, jos kirjoitat sellaisen. Jos ilmoittaudut uudelleen samalla numerolla, säilytämme uudet vastauksesi, kunnes päätämme, otammeko ne käyttöön. Lisäksi tieto siitä, olemmeko soittaneet sinulle ja oletko poimijatiimissä, sekä henkilökunnan muistiinpanot. Kysymme, että olet 18-vuotias tai vanhempi ja asut Suomessa, mutta emme tallenna ikääsi. Emme kysy henkilötunnusta emmekä terveystietoja. Jos maksamme tilisiirrolla, kysymme tilinumerosi maksua varten, mutta emme tallenna sitä tähän järjestelmään. Tallennamme myös, mille poimintaretkille olet sanonut tulevasi ja mille et, sekä päivän, kellonajan, paikan ja hinnan, jotka hyväksyit. Kun ostamme sinulta marjoja, tallennamme nimesi, päivän, marjan, litrat, laadun, hinnan ja summan sekä sen, milloin ja miten maksoimme. Jos perumme kirjauksen, tallennamme myös syyn.",
          why: "Otamme sinuun yhteyttä, päätämme, pääsetkö poimijatiimiimme, ja sovimme poimimisesta. Peruste on pyyntösi päästä poimijaksi ja sopimuksemme. Tallennamme myös, kuka henkilökunnasta muutti tietojasi ja milloin, ilman nimeäsi ja puhelinnumeroasi. Sen peruste on oikeutettu etumme pitää tiedot luotettavina. Tarvitsemme ostotiedot maksamiseen, ja laki velvoittaa meidät säilyttämään ne kirjanpitoa varten. Tallennamme myös, kuka henkilökunnasta kirjasi, maksoi tai perui oston.",
          time: `Jos et tule tiimiimme, poistamme tietosi, kun hakemuksestasi tai viimeisestä vastauksestamme on kulunut ${APPLICATION_KEPT_MONTHS} kuukautta. Jos ilmoittaudut uudelleen, ${APPLICATION_KEPT_MONTHS} kuukautta alkaa alusta. Jos olet ollut tiimissä, säilytämme tiedot niin kauan kuin olet tiimissä ja ${FORMER_TEAM_KEPT_MONTHS} kuukautta sen jälkeen. Jos viimeinen retki, johon vastasit, oli myöhemmin kuin lähtösi, ${FORMER_TEAM_KEPT_MONTHS} kuukautta alkaa siitä. Ostotiedot ja nimesi niissä säilytämme kirjanpitoa varten ${PURCHASE_KEPT_YEARS} vuotta sen vuoden lopusta, jona kirjasimme oston, myös muiden tietojesi poistamisen jälkeen. Jos maksoimme tai peruimme oston myöhempänä vuonna, ${PURCHASE_KEPT_YEARS} vuotta alkaa sen vuoden lopusta. Järjestelmä muistuttaa meitä vanhoista tiedoista, ja henkilökunta poistaa ne. Varmuuskopiossa poistetut tiedot voivat säilyä vielä jonkin aikaa, kunnes tuhoamme varmuuskopion.`,
        },
        paragraphs: [
          "Tietosi näkevät vain ne henkilökunnan jäsenet, joilla on oikeus poimijoihin, yleensä omistaja ja esihenkilöt. Lisäksi henkilökunnan jäsenet, joilla on oikeus retkiin, näkevät nimesi, vastauksesi ja retkeltä ostetut litrat, mutta eivät puhelinnumeroasi. Ostot ja maksut näkevät ne, joilla on oikeus maksaa poimijoille. Annamme kirjanpitäjällemme luettelon ostoista. Siinä on nimesi, päivä, marja, litrat, laatu, hinnat ja summa sekä se, milloin ja miten maksoimme tai milloin peruimme oston. Muut poimijat ja asiakkaat eivät näe niitä.",
          "Kun olet tiimissä, saat oman linkin sivulle, jolla näet retket ja vastaat niihin. Kuka tahansa, jolla on linkki, voi avata sivun, joten älä jaa sitä. Sivulla näkyvät vain etunimesi, retket, vastauksesi sekä marjat, jotka ostimme sinulta, ja se, onko ne maksettu. Jos linkki joutuu vääriin käsiin, teemme uuden, ja vanha lakkaa toimimasta heti. Linkki lakkaa toimimasta myös, kun lähdet tiimistä.",
          "Poimijan tiedot ovat erillään asiakastiedoista. Voit milloin vain pyytää nähdä, korjata tai poistaa tietosi. Ostotietoja emme voi poistaa ennen kuin kirjanpitolaki sallii sen. Muut tietosi voimme poistaa jo sitä ennen, kun kaikki ostot on maksettu tai peruttu. Jos olet myös asiakkaamme ja haluat, että poistamme kaikki tietosi, kerro, että tarkoitat molempia.",
        ],
      },
      en: {
        heading: "Pickers",
        facts: {
          what: "Your name, phone number, town, when you can pick, whether you have a car and whether you have picked before. From the form we also store the language and your message, if you write one. If you sign up again with the same number, we keep your new answers until we decide whether to use them. Also whether we have called you and whether you are in the picking team, and notes by staff. We ask that you are 18 or over and live in Finland, but we do not store your age. We do not ask for your personal identity code or health information. If we pay by bank transfer, we ask for your account number for the payment, but we do not store it in this system. We also store which picking trips you said you are coming to and which not, and the day, time, place and price you accepted. When we buy berries from you, we store your name, the day, the berry, the litres, the quality, the price and the sum, and when and how we paid. If we cancel a record, we also store why.",
          why: "We contact you, decide whether you join our picking team, and agree on the picking. The basis is your request to become a picker and our agreement. We also store which staff member changed your details and when, without your name and phone number. The basis for that is our legitimate interest in keeping the data reliable. We need the purchase details to pay you, and the law requires us to keep them for bookkeeping. We also store which staff member recorded, paid or cancelled a purchase.",
          time: `If you do not join our team, we delete your details when ${APPLICATION_KEPT_MONTHS} months have passed since you applied or since our last answer to you. If you sign up again, the ${APPLICATION_KEPT_MONTHS} months start again. If you have been in the team, we keep the details while you are in the team and for ${FORMER_TEAM_KEPT_MONTHS} months after that. If the last trip you answered was later than the day you left, the ${FORMER_TEAM_KEPT_MONTHS} months start from that trip. We keep the purchase details, with your name in them, for bookkeeping for ${PURCHASE_KEPT_YEARS} years from the end of the year in which we recorded the purchase, also after your other details are deleted. If we paid or cancelled the purchase in a later year, the ${PURCHASE_KEPT_YEARS} years start from the end of that year. The system reminds us of old details, and staff delete them. A backup may keep deleted details for some time, until we destroy the backup.`,
        },
        paragraphs: [
          "Only staff members who have access to pickers see your details, usually the owner and managers. Staff members who have access to trips also see your name, your answers and the litres bought on the trip, but not your phone number. Those who may pay pickers see the purchases and payments. We give our accountant a list of the purchases. It has your name, the day, the berry, the litres, the quality, the prices and the sum, and when and how we paid or when we cancelled the purchase. Other pickers and customers do not see them.",
          "When you are in the team, you get your own link to a page where you see the trips and answer them. Anybody who has the link can open the page, so do not share it. The page shows only your first name, the trips, your answers, and the berries we bought from you and whether they are paid. If the link gets into the wrong hands, we make a new one, and the old one stops working at once. The link also stops working when you leave the team.",
          "Picker details are kept apart from customer details. You can ask at any time to see, correct or delete your details. We cannot delete purchase details before the bookkeeping law allows it. We can delete your other details before that, once every purchase is paid or cancelled. If you are also our customer and want us to delete all your data, tell us that you mean both.",
        ],
      },
    },
  },
  {
    // The website chat (#1199, #1205) and reservations in it (#1210). The owner accepted these words, and "use the chat on the website" below, on 31 December 2026. They say "when you write", so they are true also while the chat is off.
    updated: "2026-12-31",
    text: {
      fi: {
        heading: "Keskustelu verkkosivulla",
        facts: {
          what: "Kun kirjoitat henkilökunnalle: viestisi, nimesi, puhelinnumerosi, vastauksemme ja se, oletko nähnyt ne. Lisäksi se, mitä kysyit automaattiselta avustajalta ennen viestiä. Jos kysyt vain avustajalta, emme kysy nimeäsi emmekä numeroasi. Jos teet varauksen keskustelussa, kysymme ne varausta varten. Varaus säilyy kuten muutkin varaukset, ja siitä näkyy, että se tuli keskustelusta. Laskemme kysymysten aiheet. Jos avustaja ei ymmärrä kysymystä, tallennamme sen sanat. Poistamme niistä numerot ja osoitteet sekä nimet, jotka ohjelma tunnistaa. Henkilökunta voi opettaa avustajalle kysymyksestä yksittäisiä sanoja. Ne jäävät avustajan sanalistaan ilman tietoa kysyjästä. Henkilökunta voi lisäksi kirjata keskusteluun omia muistiinpanoja ja sen, mitä sovimme puhelimessa.",
          why: "Vastaamme sinulle. Peruste on pyyntösi. Yhdistämme viestin asiakastietoihisi puhelinnumeron perusteella, ja henkilökunta tarkistaa sen. Jos numero on uusi, teemme sinulle asiakastiedot. Jos olet kirjoittanut henkilökunnalle samalla laitteella ja samalla puhelinnumerolla, yhdistämme varauksen keskusteluun automaattisesti. Avustajan kysymyksistä näemme, mitä vastauksia puuttuu. Sen peruste on oikeutettu etumme parantaa palvelua.",
          time: `Jokaisen viestin, muistiinpanon ja puhelumerkinnän ${MESSAGES_KEPT_MONTHS} kuukautta. Nimen ja numeron asiakastiedoissa ${PROFILE_KEPT_MONTHS} kuukautta viimeisestä viestistä tai päättyneestä varauksesta. Kysymykset, joita avustaja ei ymmärtänyt, ${CHAT_QUESTIONS_KEPT_DAYS} päivää. Aiheiden määrät, joista ei näe kysyjää, ${CHAT_COUNTS_KEPT_MONTHS} kuukautta. Poistamme tiedot silloin tai pian sen jälkeen. Pidempään vain, jos laki vaatii sitä tai asia on vielä kesken. Varmuuskopiossa poistetut tiedot voivat säilyä vielä jonkin aikaa, kunnes tuhoamme varmuuskopion.`,
        },
        paragraphs: ["Viestit näkevät ne henkilökunnan jäsenet, joilla on oikeus viesteihin. Kun kirjoitat henkilökunnalle, laitteellesi tallentuu yksi eväste, jotta näet vastauksen. Voit milloin vain pyytää nähdä tai poistaa viestisi."],
      },
      en: {
        heading: "Chat on the website",
        facts: {
          what: "When you write to our staff: your message, name, phone number, our answers and whether you have seen them. Also what you asked the automatic assistant before the message. If you only ask the assistant, we do not ask for your name or number. If you make a reservation in the chat, we ask for them for the reservation. It is kept like any other reservation, and it shows that it came from the chat. We count the topics of questions. If the assistant does not understand a question, we store its words. We remove numbers and addresses, and the names that the program recognises. Staff can teach the assistant single words from a question. They stay in the assistant's word list without any information about who asked. Staff can also add their own notes to the conversation, and what we agreed on the phone.",
          why: "We answer you. The basis is your request. We link the message to your customer details by the phone number, and staff check it. If the number is new, we make customer details for you. If you have written to our staff on the same device with the same phone number, we link the reservation to that conversation automatically. The assistant's questions show us which answers are missing. The basis for that is our legitimate interest in improving the service.",
          time: `Each message, note and call record for ${MESSAGES_KEPT_MONTHS} months. The name and number in the customer details for ${PROFILE_KEPT_MONTHS} months after the last message or finished reservation. Questions the assistant did not understand for ${CHAT_QUESTIONS_KEPT_DAYS} days. The counts of topics, which do not show who asked, for ${CHAT_COUNTS_KEPT_MONTHS} months. We delete the data then or soon after. Longer only if the law requires it or a matter is still open. A backup may keep deleted details for some time, until we destroy the backup.`,
        },
        paragraphs: ["Staff members who have access to messages see them. When you write to our staff, one cookie is stored on your device so that you can see the answer. You can ask at any time to see or delete your messages."],
      },
    },
  },
  {
    updated: "2027-01-02",
    // The request limits of the public pages (#1194, `src/domain/request-limits.ts`): the waiting list, the picker form, reviews, asking to cancel (#1221), the chat (#1199, #1205) and the picker's own page (#1190). The owner accepted the first sentence on 31 December 2026.
    more: {
      fi: "Kun lähetät lomakkeen odotuslistalle tai poimijaksi, kirjoitat arvostelun, pyydät varauksen perumista, käytät verkkosivun keskustelua tai käytät poimijan omaa sivua, laskemme, montako pyyntöä yhteydestäsi tulee, jotta voimme estää väärinkäytön. Emme tallenna IP-osoitetta, vaan siitä päivän avaimella tehdyn tunnisteen. Poistamme laskurit ja avaimen seuraavana päivänä tai pian sen jälkeen. Varmuuskopiossa ne voivat säilyä vielä jonkin aikaa, kunnes tuhoamme varmuuskopion.",
      en: "When you send the waiting list or the picker form, write a review, ask to cancel a reservation, use the chat on the website or use a picker's own page, we count how many requests come from your connection, so we can stop misuse. We do not store the IP address, only a code made from it with a key of that day. We delete the counts and the key the next day or soon after. A backup may keep them for some time, until we destroy the backup.",
    },
    whileCounting: {
      fi: "Laskemme myös, montako kertaa sivumme avataan, mistä niille tullaan ja mitä marjaa varauslinkki koskee. Tallennamme vain päivän summat. Niistä ei näe, kuka sivun avasi, eikä niitä yhdistetä varauksiin. Peruste on oikeutettu etumme nähdä, miten kauppaamme käytetään.",
      en: "We also count how many times our pages are opened, where visits come from and which berry a reservation link is for. We save only the totals of each day. They do not show who opened a page, and they are not connected to reservations. The basis is our legitimate interest in seeing how our shop is used.",
    },
    text: {
      fi: {
        heading: "Kun avaat sivun",
        facts: {
          what: "Laitteesi IP-osoite ja tekniset tiedot, jotka selain lähettää.",
          why: "Palvelin tarvitsee ne, jotta se voi lähettää sivun sinulle ja suojata palvelua. Peruste on oikeutettu etumme pitää sivusto toiminnassa ja turvallisena.",
          time: "Emme tallenna asiakkaan IP-osoitetta omiin tietoihimme. Sivuston ylläpitäjä Vercel säilyttää sitä lokeissaan omien säilytysaikojensa mukaan.",
        },
      },
      en: {
        heading: "When you open a page",
        facts: {
          what: "The IP address of your device and technical details that the browser sends.",
          why: "The server needs them to send you the page and to protect the service. The basis is our legitimate interest in keeping the site working and safe.",
          time: "We do not store a customer’s IP address in our own data. Vercel, which hosts the site, keeps it in its logs for its own set times.",
        },
      },
    },
  },
  {
    updated: "2027-01-02",
    text: {
      fi: {
        heading: "Kuka näkee tiedot",
        paragraphs: [
          "Meillä tiedot näkee METSÄNILOn henkilökunta. Kirjanpitäjämme saa kirjanpitoa varten tiedot myynneistä ja marjoista, jotka ostamme poimijoilta. Niissä on asiakkaan tai poimijan nimi, päivä, marjat ja summa. Emme myy tietojasi.",
          "Vercel ylläpitää sivustoa ja Turso tietokantaa. Ne käsittelevät tietoja meidän puolestamme.",
          "Jos olemme yhteydessä WhatsAppilla tai Facebookissa, myös ne käsittelevät viestejä omien ehtojensa mukaan. Google käsittelee sähköpostin, jonka lähetät meille, ja toimitusosoitteen, kun avaamme sen kartalla.",
          "Palvelin ja tietokanta ovat EU:ssa. Jos palveluntarjoaja käsittelee tietoja Euroopan talousalueen ulkopuolella, siirto tehdään Euroopan komission hyväksymällä tavalla, esimerkiksi vakiosopimuslausekkeilla. Voit pyytää meiltä lisätietoa siirrosta ja kopion näistä ehdoista.",
        ],
      },
      en: {
        heading: "Who sees the data",
        paragraphs: [
          "On our side, METSÄNILO staff see the data. For bookkeeping, our accountant gets details of our sales and of the berries we buy from pickers. They include the name of the customer or picker, the day, the berries and the sum. We do not sell your data.",
          "Vercel hosts the site and Turso hosts the database. They process data on our behalf.",
          "If we are in contact by WhatsApp or Facebook, they also process the messages under their own terms. Google processes the email you send us, and the delivery address when we open it on a map.",
          "The server and the database are in the EU. If a provider processes data outside the European Economic Area, the transfer uses a way approved by the European Commission, such as Standard Contractual Clauses. You can ask us for more information about the transfer and for a copy of these terms.",
        ],
      },
    },
  },
  {
    updated: "2026-12-31",
    text: {
      fi: {
        heading: "Oikeutesi",
        paragraphs: [
          "Voit pyytää tietosi itsellesi tai siirrettäväksi. Voit myös pyytää, että korjaamme tai poistamme ne tai rajoitamme niiden käyttöä, ja vastustaa käyttöä, jonka peruste on oikeutettu etumme. Joskus laki vaatii meitä säilyttämään tiedon. Silloin kerromme siitä.",
          "Emme tee sinua koskevia päätöksiä automaattisesti.",
          "Jos mielestäsi käsittelemme tietojasi väärin, voit valittaa tietosuojavaltuutetun toimistolle: tietosuoja.fi.",
        ],
      },
      en: {
        heading: "Your rights",
        paragraphs: [
          "You can ask for your data, for yourself or to move it elsewhere. You can also ask us to correct it, delete it or limit its use, and object to a use that is based on our legitimate interest. Sometimes the law requires us to keep something. Then we will tell you.",
          "We make no automated decisions about you.",
          "If you think we handle your data wrongly, you can complain to the Office of the Data Protection Ombudsman: tietosuoja.fi.",
        ],
      },
    },
  },
];

const labels = {
  fi: { title: "Tietosuojaseloste", who: "Kuka tietoja käsittelee", what: "Mitä", why: "Miksi", time: "Kuinka kauan", cookies: "Evästeet" },
  en: { title: "Privacy notice", who: "Who handles your data", what: "What", why: "Why", time: "How long", cookies: "Cookies" },
} satisfies Record<Locale, Record<string, string>>;

export function PrivacyNotice({ locale, theme, legal: { Page: LegalPage, Section: LegalSection, linkClass: legalLink }, shop, today, businessName, businessId, countsVisits, orderPages }: { locale: Locale; theme: StorefrontThemeKey; /** From the look. */ legal: LegalParts; shop?: ShopInfo; today?: string; businessName?: string | null; businessId?: string | null; countsVisits?: boolean; orderPages?: boolean }) {
  const phone = shop?.contactPhone;
  const email = shop?.contactEmail || FALLBACK_EMAIL;
  const fi = locale === "fi";
  const t = labels[locale];
  const cookies = { href: fi ? "/fi/evasteet" : "/en/cookies", label: t.cookies };
  const company = `${businessName || "METSÄNILO"}${businessId ? ` (${fi ? "Y-tunnus" : "business ID"} ${businessId})` : ""}`;
  // The same in both languages, so a link to one part works after changing the language.
  const partId = (index: number) => `part-${index + 1}`;
  const contents = [{ id: "who", heading: t.who }, ...parts.map(({ text }, index) => ({ id: partId(index), heading: text[locale].heading })), { id: "cookies", heading: t.cookies }];
  return (
    <LegalPage locale={locale} theme={theme} shop={shop} today={today} contents={contents} title={t.title} updated={parts.map(({ updated }) => updated).sort().at(-1)!} switchHref={fi ? "/en/privacy" : "/fi/tietosuoja"} other={cookies}>
      <LegalSection id="who" heading={t.who}>
        <p>{fi ? `Rekisterinpitäjä on ${company}.` : `The data controller is ${company}.`}</p>
        <p>{fi ? "Kysy tiedoistasi tai pyydä ne itsellesi:" : "Ask about your data or request it:"} <a className={`${legalLink} wrap-anywhere`} href={`mailto:${email}`}>{email}</a>{phone && <> {fi ? "tai" : "or"} <a className={`${legalLink} whitespace-nowrap`} href={`tel:${phone}`}>{formatPhone(phone)}</a></>}</p>
      </LegalSection>
      {parts.map(({ text, whileCounting, whileOrderPages, more }, index) => {
        const { heading, facts, paragraphs } = text[locale];
        return (
          <LegalSection key={heading} id={partId(index)} heading={heading}>
            {facts && <dl className="space-y-3">{(["what", "why", "time"] as const).map((fact) => <div key={fact}><dt className="font-bold">{t[fact]}</dt><dd>{facts[fact]}</dd></div>)}</dl>}
            {paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            {more && <p>{more[locale]}</p>}
            {orderPages && whileOrderPages && <p>{whileOrderPages[locale]}</p>}
            {countsVisits && whileCounting && <p>{whileCounting[locale]}</p>}
          </LegalSection>
        );
      })}
      <LegalSection id="cookies" heading={t.cookies}>
        <p>{fi ? "Kauppa ei tallenna laitteellesi evästeitä, kun katselet ja varaat marjoja. Jos kirjoitat henkilökunnalle keskustelussa, tallennamme yhden evästeen. Lue lisää:" : "The shop stores no cookies on your device when you look around and reserve berries. If you write to our staff in the chat, we store one cookie. Read more:"} <Link className={legalLink} href={cookies.href}>{cookies.label}</Link></p>
      </LegalSection>
    </LegalPage>
  );
}
