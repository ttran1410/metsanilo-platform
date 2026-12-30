/** The one rule for phone numbers (#1157): how a typed number is read, saved and searched. It has no imports, so forms can use it too. */

/** The calling code of each country. Where countries share a code, the first one listed gets a number that was typed with it. */
export const CALLING_CODES = {
  FI: "358", AX: "358", SE: "46", NO: "47", SJ: "47", DK: "45", EE: "372", LV: "371", LT: "370",
  US: "1", CA: "1", AG: "1", AI: "1", AS: "1", BB: "1", BM: "1", BS: "1", DM: "1", DO: "1", GD: "1", GU: "1", JM: "1", KN: "1", KY: "1", LC: "1", MP: "1", MS: "1", PR: "1", SX: "1", TC: "1", TT: "1", VC: "1", VG: "1", VI: "1",
  GB: "44", GG: "44", IM: "44", JE: "44", RU: "7", KZ: "7", AU: "61", CC: "61", CX: "61", IT: "39", VA: "39", MA: "212", EH: "212", GP: "590", BL: "590", MF: "590", RE: "262", YT: "262", CW: "599", BQ: "599", SH: "290", TA: "290",
  AC: "247", AD: "376", AE: "971", AF: "93", AL: "355", AM: "374", AO: "244", AR: "54", AT: "43", AW: "297", AZ: "994", BA: "387", BD: "880", BE: "32", BF: "226", BG: "359", BH: "973", BI: "257", BJ: "229", BN: "673", BO: "591", BR: "55", BT: "975", BW: "267", BY: "375", BZ: "501",
  CD: "243", CF: "236", CG: "242", CH: "41", CI: "225", CK: "682", CL: "56", CM: "237", CN: "86", CO: "57", CR: "506", CU: "53", CV: "238", CY: "357", CZ: "420", DE: "49", DJ: "253", DZ: "213", EC: "593", EG: "20", ER: "291", ES: "34", ET: "251",
  FJ: "679", FK: "500", FM: "691", FO: "298", FR: "33", GA: "241", GE: "995", GF: "594", GH: "233", GI: "350", GL: "299", GM: "220", GN: "224", GQ: "240", GR: "30", GT: "502", GW: "245", GY: "592", HK: "852", HN: "504", HR: "385", HT: "509", HU: "36",
  ID: "62", IE: "353", IL: "972", IN: "91", IO: "246", IQ: "964", IR: "98", IS: "354", JO: "962", JP: "81", KE: "254", KG: "996", KH: "855", KI: "686", KM: "269", KP: "850", KR: "82", KW: "965", LA: "856", LB: "961", LI: "423", LK: "94", LR: "231", LS: "266", LU: "352", LY: "218",
  MC: "377", MD: "373", ME: "382", MG: "261", MH: "692", MK: "389", ML: "223", MM: "95", MN: "976", MO: "853", MQ: "596", MR: "222", MT: "356", MU: "230", MV: "960", MW: "265", MX: "52", MY: "60", MZ: "258", NA: "264", NC: "687", NE: "227", NF: "672", NG: "234", NI: "505", NL: "31", NP: "977", NR: "674", NU: "683", NZ: "64",
  OM: "968", PA: "507", PE: "51", PF: "689", PG: "675", PH: "63", PK: "92", PL: "48", PM: "508", PS: "970", PT: "351", PW: "680", PY: "595", QA: "974", RO: "40", RS: "381", RW: "250", SA: "966", SB: "677", SC: "248", SD: "249", SG: "65", SI: "386", SK: "421", SL: "232", SM: "378", SN: "221", SO: "252", SR: "597", SS: "211", ST: "239", SV: "503", SY: "963", SZ: "268",
  TD: "235", TG: "228", TH: "66", TJ: "992", TK: "690", TL: "670", TM: "993", TN: "216", TO: "676", TR: "90", TV: "688", TW: "886", TZ: "255", UA: "380", UG: "256", UY: "598", UZ: "998", VE: "58", VN: "84", VU: "678", WF: "681", WS: "685", XK: "383", YE: "967", ZA: "27", ZM: "260", ZW: "263",
} as const;
export type PhoneCountry = keyof typeof CALLING_CODES;
const COUNTRIES = Object.keys(CALLING_CODES) as PhoneCountry[];

/** Codes where a first zero is a part of the number, or never written. Everywhere else it is left out after the country code. */
const KEEPS_ZERO = new Set(["1", "30", "34", "39", "45", "47", "48", "225", "229", "241", "242", "351", "352", "354", "356", "371", "372", "378", "420"]);
/** Fewest and most digits after the country code, where they are known better than the limits of any phone number (7 to 15 with the code). */
const LENGTHS: Record<string, [number, number]> = {
  "358": [7, 10], "46": [7, 9], "47": [8, 8], "45": [8, 8], "372": [7, 8], "371": [8, 8], "370": [8, 8], "1": [10, 10], "7": [10, 10], "31": [9, 9], "33": [9, 9], "34": [9, 9], "36": [8, 9], "44": [9, 10], "48": [9, 9], "49": [7, 11], "66": [8, 9], "375": [9, 9], "380": [9, 9], "993": [8, 8],
};

/** Finnish numbers that start like this belong to mobiles, which are longer than the shortest landlines (Traficom's numbering plan). */
const FINNISH_MOBILE = /^(4[0-8]|50)/;
const FINNISH_MOBILE_FEWEST = 8;
/** 0600, 0700, 0800 and their neighbours: service numbers, never a customer's own. */
const FINNISH_SERVICE = /^[678]0/;

/** Why a number cannot be saved. The API sends these as the code of the field. */
export type PhoneProblem = "PHONE_TOO_SHORT" | "PHONE_TOO_LONG" | "PHONE_UNKNOWN_COUNTRY" | "PHONE_SERVICE_NUMBER" | "INVALID_PHONE";
export type PhoneReading = { country: PhoneCountry; /** Without the country code and its zero. */ national: string; /** The international form, such as +358401234567. */ saved: string; problem?: undefined } | { problem: PhoneProblem; saved?: undefined };

/** Without spaces, dashes and brackets, and without the invisible marks that come with a pasted number. */
const compact = (text: string) => text.replace(/[\s().\/\p{Pd}\p{Cf}]/gu, "");
/** The digits from the country code on, or null for a number without `+` or `00`. */
const afterPrefix = (number: string) => number.startsWith("+") ? number.slice(1) : number.startsWith("00") ? number.slice(2) : null;
const withoutZero = (national: string, country: PhoneCountry) => KEEPS_ZERO.has(CALLING_CODES[country]) ? national : national.replace(/^0+/, "");

function splitCode(digits: string, preferred: PhoneCountry) {
  const country = [preferred, ...COUNTRIES].find((item) => digits.startsWith(CALLING_CODES[item]));
  return country && { country, national: withoutZero(digits.slice(CALLING_CODES[country].length), country) };
}

function checked(country: PhoneCountry, national: string): PhoneReading {
  const code = CALLING_CODES[country];
  const [shortest, most] = LENGTHS[code] ?? [7 - code.length, 15 - code.length];
  const finnish = code === CALLING_CODES.FI;
  if (finnish && FINNISH_SERVICE.test(national)) return { problem: "PHONE_SERVICE_NUMBER" };
  const fewest = finnish && FINNISH_MOBILE.test(national) ? FINNISH_MOBILE_FEWEST : shortest;
  if (national.length < fewest) return { problem: "PHONE_TOO_SHORT" };
  if (national.length > most) return { problem: "PHONE_TOO_LONG" };
  return { country, national, saved: `+${code}${national}` };
}

function readWithCode(digits: string, preferred: PhoneCountry): PhoneReading {
  const parts = splitCode(digits, preferred);
  if (parts) return checked(parts.country, parts.national);
  return { problem: digits.length > 3 ? "PHONE_UNKNOWN_COUNTRY" : "PHONE_TOO_SHORT" };
}

/** Reads a number as a person types it. Without a country code it belongs to `country`. */
export function readPhone(text: string, country: PhoneCountry = "FI"): PhoneReading {
  const number = compact(text);
  if (!/^\+?\d+$/.test(number)) return { problem: "INVALID_PHONE" };
  const international = afterPrefix(number);
  if (international !== null) return readWithCode(international, country);
  // 358 40 … without a plus. Another country needs its plus: 40 123 4567 89 is a Finnish number with too many digits, not a Romanian one.
  // What is wrong after the code is said, never saved as a number in Häme (03) that happens to start with 358.
  if (number.startsWith(CALLING_CODES[country])) return readWithCode(number, country);
  return checked(country, withoutZero(number, country));
}

/** What to look for in the saved numbers, also for a part of a number: `040 12` looks for `+3584012`. Null when the text is not one, or shorter than three digits. */
export function phoneSearch(text: string, country: PhoneCountry = "FI") {
  const number = compact(text);
  if (!/^\+?\d{3,}$/.test(number)) return null;
  const international = afterPrefix(number);
  if (international === null) return number.startsWith("0") ? `+${CALLING_CODES[country]}${withoutZero(number, country)}` : number;
  const parts = splitCode(international, country);
  return parts ? `+${CALLING_CODES[parts.country]}${parts.national}` : `+${international}`;
}

/** The country of a number that was typed with its code, or null. The rest of the number may still be missing. */
export function phoneCountry(text: string, preferred: PhoneCountry = "FI") {
  const international = afterPrefix(compact(text));
  return (international && splitCode(international, preferred)?.country) || null;
}

/** How a number is written in each country. Others go in groups of three. */
const GROUPS: Partial<Record<PhoneCountry, number[]>> = { FI: [2, 3, 5], AX: [2, 3, 5], SE: [2, 3, 2, 2], NO: [3, 2, 3], DK: [2, 2, 2, 2], EE: [4, 4], LT: [3, 5], LV: [2, 3, 3], GB: [4, 6], TH: [2, 3, 4] };

export function spacedPhone(national: string, country: PhoneCountry) {
  const parts: string[] = [];
  let rest = national;
  for (const size of GROUPS[country] ?? [3, 3, 3, 3, 3]) {
    if (rest) parts.push(rest.slice(0, size));
    rest = rest.slice(size);
  }
  return parts.join(" ") + rest;
}

/** A saved number as people read it, such as +358 40 123 4567. What is no number stays as it is. */
export function formatPhone(phone: string) {
  const reading = readPhone(phone);
  return reading.saved ? `+${CALLING_CODES[reading.country]} ${spacedPhone(reading.national, reading.country)}` : phone;
}

/** The country code first and digits only, as WhatsApp links need it. */
export const phoneDigits = (phone: string) => (readPhone(phone).saved ?? phone).replace(/\D/g, "");
