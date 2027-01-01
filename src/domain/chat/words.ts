/**
 * The word lists of the chat (docs/design/inbox-chat-waiting-list/chatbot.md). Taken from the approved prototype.
 *
 * A word ends in `*` when any ending fits, which Finnish needs: `puhd*` finds puhdas and puhdistettu. A word with a space
 * is a phrase. Before a word, `!` counts 4 points, nothing 2 and `~` 1; `=` allows no typing mistake.
 */

/** The topics of chatbot.md. `custom:` topics come with the staff's own answers (#1206). */
export type TopicKey = "now" | "price" | "days" | "berry" | "pickup" | "season" | "contact" | "delivery" | "reserve" | "pay" | "change" | "clean" | "origin" | "picker" | "large" | `custom:${string}`;

/** The shop's own answer (#1206). */
export type CustomKey = `custom:${string}`;
/** A topic with word lists here. "mine" and "list" are questions about one person, which only staff answer. */
export type BuiltInKey = Exclude<TopicKey, "berry" | CustomKey> | "mine" | "list";
/** A topic the words can reach. */
export type MatchKey = BuiltInKey | CustomKey;

type Words = { fi: string[]; en: string[] };
type Texts = { fi: string; en: string };

export type TopicWords = {
  key: BuiltInKey;
  /** The question on its button. */
  question: Texts;
  words: Words;
  /** A text answer. A topic without one is built from the shop's data. */
  text?: Texts;
  /** The answer offers to write to staff and to call. */
  staff?: true;
};

/** After how to cancel, on How it works and in the chat, only while customers have a page for their order (#1221, #1402). */
export const CANCEL_ON_PAGE: Texts = { fi: "Jos sinulla on linkki varauksesi sivulle, voit pyytää perumista myös siellä.", en: "If you have the link to your reservation’s page, you can also ask to cancel there." };

/** "Ovatko marjat puhtaita" asks (#1471); "puhtaita mustikoita" only describes the berries wanted. */
const ASKED_CLEAN = ["marjat", "mustikat", "puolukat", "vadelmat", "kantarellit", "ne", "ovatko"].flatMap((before) => [`!${before} puhtaita`, `!${before} puhtaat`]);

export const TOPICS: readonly TopicWords[] = [
  { key: "now", question: { fi: "Mitä marjoja on nyt?", en: "Which berries are there now?" }, words: { fi: ["valikoim*", "saatavi*", "tarjolla", "mitä marjoja", "~marjoja", "~onko", "~teillä", "~nyt", "myynnissä"], en: ["available", "which berries", "what berries", "selection", "~berries", "~now", "do you have", "in stock"] } },
  { key: "price", question: { fi: "Paljonko marjat maksavat?", en: "What do the berries cost?" }, words: { fi: ["!hin*", "paljonko", "kuinka paljon", "mitä maksaa", "~maksaa", "maksavat", "kallis*", "euro*", "~litra*"], en: ["!price*", "cost*", "how much", "expensive", "euro*", "~litre*"] } },
  { key: "days", question: { fi: "Mikä päivä on vapaana?", en: "Which days are free?" }, words: { fi: ["vapa*", "~päiv*", "~milloin", "~koska", "jäljellä", "riittä*", "viikonlop*", "~vielä"], en: ["free day*", "free", "~day*", "~when", "left", "weekend"] } },
  { key: "pickup", question: { fi: "Mistä ja milloin haen marjat?", en: "Where and when do I collect?" }, words: { fi: ["nou*", "haen", "hakea", "haetaan", "haku*", "osoit*", "tori*", "missä", "~mistä", "mihin aikaan", "monelta", "kello*"], en: ["pick up", "pickup", "collect*", "address", "where", "what time", "market", "located"] } },
  {
    key: "delivery", question: { fi: "Tuotteko marjat kotiin?", en: "Do you deliver?" },
    words: { fi: ["!kotiin*", "!toimit*", "!kuljet*", "tuotte*", "tulette*", "posti*", "postit*"], en: ["!deliver*", "home", "ship*", "bring", "post"] },
    text: { fi: "Kyllä, tuomme marjat kotiin Satakunnan alueella. Sovimme toimitusmaksusta ja ajasta kanssasi ennen toimitusta.", en: "Yes, we bring the berries home in Satakunta. We agree on the delivery fee and the time with you first." },
  },
  {
    key: "reserve", question: { fi: "Miten varaan?", en: "How do I reserve?" },
    words: { fi: ["varaan", "varata", "tilaan", "tilata", "ostaa", "~miten", "~voinko", "ohje*"], en: ["reserve", "order", "buy", "~how do", "book"] },
    text: { fi: "Valitse marja ja ämpäri, sitten päivä. Jätä nimi ja puhelinnumero. Me vahvistamme varauksen sinulle. Et tarvitse tiliä.", en: "Choose a berry and a bucket, then a day. Leave your name and phone number. We confirm it to you. You need no account." },
  },
  { key: "pay", question: { fi: "Miten maksan?", en: "How do I pay?" }, words: { fi: ["!käteis*", "!mobilepay*", "!kort*", "=maksan", "maksu*", "lasku*", "!tilisiir*", "!ennak*", "!etukät*"], en: ["pay", "paying", "payment*", "!cash", "!bank transfer", "!card*", "invoice", "advance", "mobilepay"] } },
  {
    key: "change", question: { fi: "Miten muutan tai perun varauksen?", en: "How do I change or cancel?" },
    words: { fi: ["!peru*", "!muut*", "!siirt*", "vaihta*", "!en pääse*", "!en ehdi*", "myöhäs*"], en: ["!cancel*", "!change*", "move", "cannot come", "can t come", "!cannot make it", "!can not make it", "!can t make it", "!cant make it", "late"] },
    text: { fi: "Soita tai kirjoita henkilökunnalle. Kerro varausnumero, nimi ja puhelinnumero.", en: "Call or write to our staff. Tell them your reservation number, name and phone number." },
    staff: true,
  },
  {
    key: "clean", question: { fi: "Onko marjat puhdistettu?", en: "Are the berries cleaned?" },
    words: { fi: ["!puhd*", ...ASKED_CLEAN, "!peratt*", "peratu*", "rosk*", "lehti*", "!pakast*", "pakat*", "tuore*", "pestä", "pesty*"], en: ["!clean*", "leaves", "!freez*", "fresh*", "packed", "wash*"] },
    text: { fi: "Kyllä. Marjat puhdistetaan ja tarkistetaan käsin. Voit syödä ne tuoreina tai laittaa pakastimeen.", en: "Yes. The berries are cleaned and checked by hand. Eat them fresh or put them in the freezer." },
  },
  {
    key: "origin", question: { fi: "Mistä marjat tulevat?", en: "Where do the berries come from?" },
    words: { fi: ["!kotimai*", "!alkuper*", "suomal*", "poimi*", "tulevat", "~tulee", "~mistä", "metsä*"], en: ["!finnish", "!origin", "come from", "!berries come from", "!are the berries from", "picked", "forest*", "wild"] },
    text: { fi: "Oma poimijatiimimme poimii marjat Satakunnan metsistä.", en: "Our own team picks the berries in the forests of Satakunta." },
  },
  // Working as a picker (#1471). Phrases, so "poimijat" (our pickers) and "picked" stay with where the berries come from.
  {
    key: "picker", question: { fi: "Miten pääsen poimijaksi?", en: "How do I become a picker?" },
    words: {
      fi: ["!poimijaksi", "!poimijoiksi", "!tarvitsetteko poimij*", "!tarvitaanko poimij*", "!haetteko poimij*", "!etsittekö poimij*", "!otatteko poimij*", "!uusia poimij*", "!tulla poimimaan", "!pääsenkö poimimaan"],
      en: ["!be a picker*", "!as a picker*", "!become a picker*", "!as picker*", "!become picker*", "!need pickers", "!hiring pickers", "!new pickers", "!picking job*"],
    },
  },
  { key: "season", question: { fi: "Milloin kausi alkaa?", en: "When does the season start?" }, words: { fi: ["!kausi*", "!kaude*", "sato*", "alkaa", "alkavat", "~milloin", "~tulee", "loppu*", "ensi vuo*"], en: ["!season*", "harvest", "start*", "~when", "next year", "end*"] } },
  {
    key: "large", question: { fi: "Voinko ottaa monta ämpäriä?", en: "Can I take many buckets?" },
    words: { fi: ["ämpär*", "!monta", "useit*", "useam*", "enemmän", "iso", "ison"], en: ["bucket*", "!many", "several", "more than", "large"] },
    text: { fi: "10 litran ämpäreitä voit varata niin monta kuin sille päivälle riittää marjoja. Pienempiä kokoja voi varata yhden kerrallaan.", en: "Take as many 10-litre buckets as there are berries for that day. Smaller sizes: one per reservation." },
  },
  { key: "contact", question: { fi: "Mikä on puhelinnumeronne?", en: "What is your phone number?" }, words: { fi: ["!puhelin*", "soitta*", "soitan", "numeronne", "auki*", "yhteys*", "sähköpost*"], en: ["!phone*", "call", "open*", "contact", "email"] } },
  {
    key: "list", question: { fi: "Olenko jonossa?", en: "Am I on the waiting list?" },
    words: { fi: ["!jono*", "!listal*", "!odotuslis*"], en: ["!waiting list", "!on the list", "!queue"] },
    text: { fi: "En näe nimiä enkä puhelinnumeroita. Henkilökunta tarkistaa asian sinulle.", en: "I cannot see names or phone numbers. Our staff will check it for you." },
    staff: true,
  },
  {
    key: "mine", question: { fi: "Onko varaukseni vahvistettu?", en: "Is my reservation confirmed?" },
    words: { fi: ["!varaukseni", "!tilaukseni", "!varausnumero*", "!vahvist*"], en: ["!my reservation", "!my order", "!confirm*", "reservation number"] },
    text: { fi: "En näe varauksia, koska en voi tarkistaa, kuka kysyy. Henkilökunta katsoo sen sinulle.", en: "I cannot see reservations, because I cannot check who is asking. Our staff will look it up for you." },
    staff: true,
  },
];

/** These always go to a person. The chat never tries to answer them. "valit*" finds "valittaa" in every form; `CHOOSING` are the words that only look like it. */
export const CAREFUL: Words = { fi: ["allerg*", "homee*", "homei*", "huono*", "=pilaan*", "valit*", "reklam*", "hyvit*", "takaisin", "sairas*", "virhe*", "puuttu*", "pettyn*", "pilal*", "mätä*", "mätiä", "mädän*", "mädät", "mato", "matoa", "matoj*", "matoi*"], en: ["allerg*", "mould*", "mold*", "bad", "rotten", "complain*", "refund", "money back", "sick", "wrong", "missing", "disappoint*", "spoil*", "worm*"] };

/**
 * "Valita" (choose) and "valitettavasti" (unfortunately), which begin as "valittaa" (complain) does (#1424). Only the forms
 * that are never a complaint: a form that is not here goes to a person, which is the safe mistake.
 */
export const CHOOSING = /^valit(?:a|ako|aan|aanko|se.*|si.*|tu.*|tiin|tavissa.*|tavana.*|ettava.*)$/;

/** "Can I choose the pickup day?" asks for the free days, unless the question is also about something else, such as a delivery or cancelling (#1424). */
export const CHOOSE_DAY: Words = { fi: ["valita noutopäiv*", "valita päiv*", "noutopäivän valita", "päivän valita"], en: ["choose the day*", "choose a day*", "choose my day*", "choose the pickup day*", "choose the pick up day*"] };

/** Clearly not about the shop. Staff add words under the key `off` (#1206). */
export const OFF: Words = { fi: ["pizza*", "=sää", "säätila", "sääennus*", "vitsi*", "runo*", "presiden*", "pääminist*", "iphone*", "tietokon*", "jalkapal*", "pääkaupun*", "läksy*", "musiik*"], en: ["weather", "joke*", "poem*", "prime minister", "computer*", "football", "homework", "music", "capital of"] };

/** The time of day (#1471): only as the whole question, so "what time is pickup" stays about pickup. */
export const CLOCK = /^(what time is it|what is the time|what s the time|whats the time|paljonko kello( on)?|paljonko on kello|mitä kello on|mikä kello on)( now| nyt)?$/;

/** Baking with berries: not something the chat knows, but close to the shop, so staff see it. */
export const RECIPE: Words = { fi: ["resept*", "piirak*", "leivo*", "leipo*"], en: ["recipe*", "=pie", "=cake", "bake*"] };

/** Berries the shop does not sell. A berry it lists is found first. */
export const OTHER_BERRIES: Words = { fi: ["lakka*", "hilla*", "karpalo*", "mansik*", "tyrni*", "herne*"], en: ["cloudberr*", "cranberr*", "strawberr*", "pea", "peas"] };

/** Other names of a berry, by the stem of its Finnish name. The rest of its words come from its names in the shop. */
export const BERRY_SYNONYMS: Readonly<Record<string, string[]>> = {
  // "bluberries" lacks a letter in the middle, which no typing mistake rule finds.
  mustik: ["blueberr*", "bluberr*"],
  kantarel: ["keltavahver*", "sien*", "mushroom*"],
  vadelm: ["vatu*"],
};

export const PERSON: Words = { fi: ["ihmi*", "henkilö*", "asiakaspalv*", "myyjä*", "puhua", "oikea*"], en: ["human", "person", "staff", "someone", "talk to", "agent"] };
export const HELLO: Words = { fi: ["hei", "moi", "terve", "päivää", "moikka"], en: ["hi", "hello", "hey"] };
export const THANKS: Words = { fi: ["kiito*", "kiitti"], en: ["thank*", "thanks"] };

/** Everyday words that say nothing about the subject. Any other unknown word makes a weak match unsure. */
export const PLAIN = new Set(("ja tai on onko ovat oli olla ole olen voi voiko voin voinko saa saako saan pitää pitääkö mikä mitä mitkä mihin mistä missä miten milloin koska kuinka kuka paljon paljonko kun jos että niin nyt vielä vain myös sitten noin yksi kaksi kolme minä minun me te teillä teiltä teidän teidät meille minulle sinä se ne tämä tänään huomenna huomiseksi päivä päivänä haluan haluaisin tarvitsen kiitos hei moi litra litraa litran l kg kilo kilon euro euroa maksaa tulee tulla tuletteko olette oletteko ostaa käykö ämpäri ämpärin ei en asti aikaan marja marjat marjoja marjojen marjan marjasta "
  + "a an the is are was be am i you we they it my your our me us of to in on at for from with by and or not no do does did can could will would should may what which when where who how much many there this that these those have has get want need like please today tomorrow now still any some one two three ten come buy bucket get litre litres liter liters kilo berry berries shop").split(" "));

/** Words so general that they fit any subject: "How much is a car?" must not get the price of berries. */
export const VAGUE = /^(paljonko|kuinka paljon|maksaa|how much|costs?|where|missä|mistä|what time|when|milloin|buy|ostaa|order|how do|miten|onko|voinko|do you have|now|nyt|kello|\d{4}-.*)$/;

/**
 * The days of the week from Sunday, as the customer writes them: "lauantaina", "lauantaiksi", "saturday". The Finnish
 * ones are the beginning that every ending keeps: "keskiviikkona", but "keskiviikoksi".
 */
export const WEEKDAYS = { fi: ["sunnuntai", "maanantai", "tiistai", "keskiviik", "torstai", "perjantai", "lauantai"], en: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] };
export const TODAY_WORDS = ["tänään", "today"];
export const TOMORROW_WORDS = ["huomenna", "huomiseksi", "tomorrow"];
