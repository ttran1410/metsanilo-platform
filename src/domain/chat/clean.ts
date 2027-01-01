import { knowsWord, NO_STAFF_WORDS, type BerryWords } from "./match";
import { HELLO } from "./words";

/** Email and web addresses and @names, also inside a sentence. */
const ADDRESSES = /\S+@\S+|@\S+|https?:\/\/\S+|www\.\S+|\b[\p{L}\d-]+\.(?:fi|com|net|org|eu|se|io)\b\S*/giu;
/** A name usually follows these: "nimeni on Maija", "terveisin Maija Virtanen", "my name is John". */
const NAME_AFTER = ["nimeni on", "minun nimeni on", "minä olen", "olen", "terveisin", "ystävällisin terveisin", "t", "yst", "kiitos", "nimi on", "nimeni", "oon", "terkuin", "terkut", "terv", "terveisiä", "my name is", "my names", "name is", "i am", "im", "this is", "regards", "best regards", "thanks", "thank you"];
/** The same only at the start or after a greeting: "hei tässä maija", "hi it's John". Elsewhere they mean a place or a thing: "onko täällä jäätelöä" (#1423). */
const NAME_AFTER_AT_START = ["tässä", "tässä on", "täällä", "täällä on", "its", "it is"];
/** More than `HELLO`, which also decides when the chat says hello. */
const GREETINGS = [...HELLO.fi, ...HELLO.en, "heippa", "moro", "tervehdys", "hyvää", "huomenta", "iltaa", "iltapäivää", "taas", "good", "morning", "afternoon", "evening", "again", "there"];
/** A name usually comes before these: "Maija täällä", "maija tässä", "John here". */
const NAME_BEFORE = ["täällä", "tässä", "here"];
/** At most this many words around a name phrase are taken as the name. */
const NAME_WORDS = 2;
const MAX_LENGTH = 300;

const plain = (token: string) => token.toLowerCase().normalize("NFC").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * A question to keep for staff, without what could name the person who asked (#1199). It drops numbers and every word with a
 * digit, email and web addresses, a capitalised word that the chat does not know, wherever it stands, and up to two unknown
 * words beside a name phrase. Nothing else is kept: no punctuation and no case. Empty when nothing useful is left.
 *
 * A name typed in lowercase away from such a phrase, as in "voiko maija hakea", stays: no rule finds every name without a list of
 * all names. That is why the questions are deleted after 30 days (chatbot.md, Limits and personal data).
 */
export function cleanQuestion(question: string, berries: BerryWords[], staff = NO_STAFF_WORDS) {
  const kept: string[] = [];
  for (const sentence of question.replace(ADDRESSES, " ").split(/(?<=[.!?])\s+|\n+/u)) {
    const tokens = sentence.split(/\s+/u).filter(Boolean);
    const words = tokens.map(plain);
    const known = words.map((word) => knowsWord(word, berries, staff));
    const drop = words.map((word, index) => !word || /\d/u.test(word) || word.includes(" ") || (/^\p{Lu}/u.test(tokens[index].replace(/^\P{L}+/u, "")) && !known[index]));
    const dropUnknown = (from: number, step: 1 | -1) => {
      for (let index = from, taken = 0; index >= 0 && index < words.length && taken < NAME_WORDS && !known[index]; index += step, taken++) drop[index] = true;
    };
    for (let index = 0; index < words.length; index++) {
      const atStart = words.slice(0, index).every((word) => !word || GREETINGS.includes(word));
      for (const phrase of atStart ? [...NAME_AFTER, ...NAME_AFTER_AT_START] : NAME_AFTER) {
        const parts = phrase.split(" ");
        if (parts.every((part, offset) => words[index + offset] === part)) dropUnknown(index + parts.length, 1);
      }
      if (NAME_BEFORE.includes(words[index])) dropUnknown(index - 1, -1);
    }
    kept.push(...words.filter((_, index) => !drop[index]));
  }
  return kept.join(" ").slice(0, MAX_LENGTH).trim();
}
