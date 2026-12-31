import type { Locale } from "@/lib/format";
import { reservationWords } from "./reservation-words";

const words = {
  fi: {
    write: "Kirjoita arvostelu", rating: "Millainen kokemus oli?", ratings: ["Heikko", "Välttävä", "Kohtalainen", "Hyvä", "Erinomainen"], text: "Kerro omin sanoin",
    name: "Nimi arvostelussa", nameExample: "Esimerkiksi Aino E.", nameChange: "Voit muuttaa nimeä.", noName: "Julkaise ilman nimeä", nameHidden: "Nimesi ei näy muille.", anonymous: "Anonyymi asiakas",
    contact: "Puhelinnumero tai sähköposti, jolla tilasit", optional: "(valinnainen)", contactHelp: "Näin voimme merkitä sinut vahvistetuksi ostajaksi. Emme julkaise tätä.",
    contactAlso: "Myös varausnumero tai Facebook-tunnus käy.",
    permission: "Kun lähetät arvostelun, annat luvan julkaista sen tällä sivustolla yllä näkyvällä nimellä.", send: "Lähetä arvostelu", sending: "Lähetetään…",
    notSent: "Arvostelua ei voitu lähettää", sentTitle: "Kiitos arvostelusta", sentText: "Luemme sen ensin ja julkaisemme sen sitten.", home: "Takaisin etusivulle",
    chooseRating: "Valitse yksi vaihtoehto.", textTooShort: "Kirjoita vähintään 10 merkkiä.", enterName: "Kirjoita nimi tai valitse ”Julkaise ilman nimeä”.",
    checkEmail: "Tarkista sähköpostiosoite.", noFacebookName: "Tästä osoitteesta ei löydy Facebook-tunnusta. Tarkista se.", onlyName: "Pelkkä nimi ei riitä. Kirjoita puhelinnumero tai sähköposti.", orEmpty: "Voit myös jättää kentän tyhjäksi.",
  },
  en: {
    write: "Write a review", rating: "How was it?", ratings: ["Poor", "Fair", "Average", "Good", "Excellent"], text: "Tell us in your own words",
    name: "Name shown with the review", nameExample: "For example Aino E.", nameChange: "You can change the name.", noName: "Publish without a name", nameHidden: "Other people do not see your name.", anonymous: "Anonymous customer",
    contact: "Phone number or email you ordered with", optional: "(optional)", contactHelp: "We use it to mark you as a verified buyer. We do not publish it.",
    contactAlso: "A reservation number or Facebook username works too.",
    permission: "When you send the review, you allow us to publish it on this site with the name shown above.", send: "Send review", sending: "Sending…",
    notSent: "The review could not be sent", sentTitle: "Thank you for your review", sentText: "We read it first and then publish it.", home: "Back to the home page",
    chooseRating: "Choose one.", textTooShort: "Write at least 10 characters.", enterName: "Write a name, or choose “Publish without a name”.",
    checkEmail: "Please check the email address.", noFacebookName: "There is no Facebook username in this address. Please check it.", onlyName: "A name is not enough. Write a phone number or an email.", orEmpty: "You can also leave the field empty.",
  },
};

/** The words of the review form. Every new look says the same. */
export const reviewWords = {
  fi: { ...words.fi, notSentText: reservationWords.fi.notSentNowText, privacy: reservationWords.fi.privacy },
  en: { ...words.en, notSentText: reservationWords.en.notSentNowText, privacy: reservationWords.en.privacy },
} satisfies Record<Locale, unknown>;
