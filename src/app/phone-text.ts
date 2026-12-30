import type { PhoneProblem } from "@/domain/phone-number";
import type { Locale } from "@/lib/format";

/** What the shop and the admin say about a number that cannot be saved. */
export const phoneProblemText: Record<Locale, Record<PhoneProblem, string>> = {
  fi: {
    PHONE_TOO_SHORT: "Numero on liian lyhyt. Tarkista se.",
    PHONE_TOO_LONG: "Numero on liian pitkä. Tarkista se.",
    PHONE_UNKNOWN_COUNTRY: "Tätä maatunnusta ei löydy. Tarkista se.",
    PHONE_SERVICE_NUMBER: "Tämä on palvelunumero. Kirjoita tavallinen puhelinnumero.",
    INVALID_PHONE: "Kirjoita tähän vain numeroita.",
  },
  en: {
    PHONE_TOO_SHORT: "The number is too short. Please check it.",
    PHONE_TOO_LONG: "The number is too long. Please check it.",
    PHONE_UNKNOWN_COUNTRY: "We do not know this country code. Please check it.",
    PHONE_SERVICE_NUMBER: "This is a service number. Write an ordinary phone number.",
    INVALID_PHONE: "Write only numbers here.",
  },
};
