import { any, clean, hit, type BerryWords, type Match } from "./match";
import { readNumbers, wordsOf, type ReadNumbers } from "./read-numbers";
import { HELLO, OTHER_BERRIES, type MatchKey } from "./words";

/** What a sentence tells about an order (#1210). `productIds` has more than one when it names two berries. */
export type OrderFacts = ReadNumbers & { productIds: string[]; method?: "PICKUP" | "DELIVERY" };

const WISH = new Set("haluan haluaisin haluamme haluaisimme varaan varaisin varaamme varaisimme tilaan tilaisin tilaamme tilaisimme otan ottaisin otamme ottaisimme ostan ostaisin tarvitsen tarvitsisin tarvitsemme want order reserve book take need".split(" "));
const WISH_PHRASES = ["would like", "i d like", "we d like"];
/** "Voisinko" and "tuletteko" are questions too; "viikko" and "verkko" are not. */
const QUESTION_ENDING = /(?<!k)k[oö]$/u;
const QUESTION_WORDS = new Set("paljonko kuinka mitä mikä mitkä miten missä mistä mihin milloin montako koska monelta minkä miksi kenelle paljon mites whose is are do does did how what when where which who why can could".split(" "));
/** They ask only as the first word: "Will you ..." but "I will take ..." */
const FIRST_QUESTION_WORDS = new Set(["will", "should", "would", "have", "has"]);
const GREETINGS = new Set([...HELLO.fi, ...HELLO.en]);
/** "Haluan kysyä mustikasta" wants an answer, not berries. */
const ASKS = new Set("kysyä kysyisin tietää tietoa apua auttaa know ask help information info".split(" "));
const NOT = new Set("en et emme ette ei eivät enkä emmekä eikä älä älkää not don dont never no cannot won wont didn didnt wouldn couldn".split(" "));
/** Told about an order that was made already. */
const PAST = new Set("ostin ostimme tilasin tilasimme varasin varasimme hain haimme sain saimme bought ordered reserved collected got oli olivat olin ollut tilannut tilanneet varannut varanneet tilattu tilattuna varattu varattuna maksoin maksoimme maksanut noudin noudimme otin otimme was were had paid received took made jäi jäivät saamatta".split(" "));
const HAS_ORDER = /(?<!\p{L})(?:have (?:an?|my) (?:order|reservation|booking)|(?:minulla|mulla|meillä) on (?:jo )?(?:varaus|tilaus))(?!\p{L})/u;
/** Berries that go back are for staff. */
const RETURNS = /^(?:palaut|return)/;

/** About these the customer wants to know something, also when the sentence names a berry and litres. */
const ONLY_ANSWER: ReadonlySet<MatchKey> = new Set<MatchKey>(["price", "clean", "origin", "picker", "season", "change", "mine", "list"]);

const YES = new Set("kyllä joo juu ok okei vahvista vahvistan lähetä yes yep confirm send".split(" "));
/** They may stand beside a yes, as in "Lähetä varauspyyntö" and "Confirm the reservation". */
const BESIDE_YES = new Set("se sen varaus varauksen varauspyyntö varauspyynnön kiitos i it the my reservation order request please thanks".split(" "));
const STOP = new Set(["ei", "ei kiitos", "en haluakaan", "lopeta tämä", "no", "no thanks", "no thank you", "stop this", "lopeta", "peru", "peruuta", "keskeytä", "en halua", "lopeta varaaminen", "stop", "cancel", "never mind", "quit", "stop reserving"]);
export function saysYes(question: string) {
  const words = wordsOf(question);
  return words.some((word) => YES.has(word)) && words.every((word) => YES.has(word) || BESIDE_YES.has(word));
}
export const saysStop = (question: string) => STOP.has(clean(question));

export function readOrder(question: string, berries: BerryWords[], today: string): OrderFacts {
  const text = clean(question), words = text.split(" ");
  const delivery = words.some((word) => /^(kotiin|toimit|kuljet|deliver)/.test(word)) || /\b(?:to (?:my |our )?home|bring\b.*\bhome)\b/.test(text);
  // "Without delivery" says how not.
  const without = words.includes("ilman") || words.includes("without");
  const numbers = readNumbers(question, today);
  // "10 litres of bilberries and strawberries": the shop has only one of them, and the litres are of both.
  const others = words.filter((word) => !berries.some((berry) => berry.words.some((pattern) => hit(pattern, word, [word]))));
  const mixed = numbers.amountMl !== undefined && any(OTHER_BERRIES, others.join(" "), others) !== null;
  const pickup = words.some((word) => /^(noud|nouto|haen|haemme|hakisin|collect|pickup)/.test(word)) || text.includes("pick up") || text.includes("pick them up");
  return {
    ...numbers, ...(mixed && { amountMl: undefined, amountUnclear: true }),
    productIds: berries.filter((berry) => berry.words.some((pattern) => hit(pattern, text, words))).map(({ productId }) => productId),
    ...(delivery !== pickup && !without && { method: delivery ? "DELIVERY" as const : "PICKUP" as const }),
  };
}

/** A question gets an answer, never an order. */
export function isQuestion(question: string) {
  const words = wordsOf(question), first = words.find((word) => !GREETINGS.has(word));
  return question.includes("?") || /\bmay (i|we)\b/i.test(question) || (first !== undefined && FIRST_QUESTION_WORDS.has(first))
    || words.some((word) => QUESTION_WORDS.has(word) || (word.length > 3 && QUESTION_ENDING.test(word)));
}

/** The sentence says what the customer wants, and does not ask, refuse or tell about an earlier order. */
export const states = (question: string) => !isQuestion(question) && !HAS_ORDER.test(clean(question))
  && !wordsOf(question).some((word) => NOT.has(word) || PAST.has(word) || ASKS.has(word) || RETURNS.test(word));

/** Something that only staff do, so an open order stops there. */
export const forStaff = (match: Match) => match.kind === "careful" || match.kind === "person" || (match.kind === "topic" && ["change", "mine", "list"].includes(match.key));

/** Whether these words start an order. A berry and litres are enough; a wish needs one of them. */
export function wantsOrder(question: string, match: Match, facts: OrderFacts) {
  if (!states(question) || forStaff(match) || match.kind === "off" || match.kind === "other") return false;
  const topics = match.kind === "topic" ? [match.key] : match.kind === "which" ? match.options : [];
  if (topics.some((key) => ONLY_ANSWER.has(key) || key.startsWith("custom:"))) return false;
  const berry = facts.productIds.length > 0, amount = facts.amountMl !== undefined || facts.amountUnclear;
  // "I want to bake a bilberry pie" is not a wish for berries to buy.
  if (match.kind === "none" && match.guess && !amount) return false;
  const text = clean(question);
  const wish = text.split(" ").some((word) => WISH.has(word)) || WISH_PHRASES.some((phrase) => ` ${text} `.includes(` ${phrase} `));
  return wish ? berry || amount : berry && amount;
}
