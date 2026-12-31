import type { Database } from "@/db/client";
import type { Locale } from "@/lib/format";
import { getPublicCatalog } from "../availability";
import { DomainError } from "../errors";
import { listPaymentMethods } from "../payment-methods";
import { findDefaultLocation, pickupDetails } from "../pickup-details";
import { listedProducts } from "../storefront-offer";
import { buildAnswer, type ChatAnswer, type ChatFacts } from "./answer";
import { berryWords, matchQuestion, type Match } from "./match";
import type { MatchKey } from "./words";

export type { ChatAnswer, ChatBlock, ChatButton, BerryState } from "./answer";
export type { TopicKey, MatchKey } from "./words";

/** A typed question, or a topic button with its berry. */
export type ChatQuestion = { locale: Locale } & ({ question: string } | { topic: MatchKey; productId?: string });

/**
 * The website chat's answer (#1198): it finds the topic by word lists and builds the answer from the shop's own data at
 * this moment, read by the same functions as the shop pages. No AI, and it never starts an order.
 */
export async function answerQuestion(database: Database, input: ChatQuestion): Promise<ChatAnswer> {
  const catalog = await getPublicCatalog(database);
  if (!catalog) throw new DomainError("NOT_FOUND", "Shop is not configured", 404);
  const { shop, today } = catalog;
  const products = listedProducts(catalog, input.locale);
  const facts: ChatFacts = {
    locale: input.locale,
    today,
    paused: !shop.active,
    seasonOver: catalog.seasonOver,
    products,
    pickup: pickupDetails(shop, await findDefaultLocation(database, shop.id, "PICKUP"), input.locale),
    contact: { phone: shop.contactPhone, email: shop.contactEmail, hours: shop.contactHours },
    paymentMethods: (await listPaymentMethods(database)).filter(({ enabled }) => enabled).map(({ method }) => method),
  };
  const berries = catalog.rows.map(({ product }) => product).filter((product, index, all) => all.findIndex((other) => other.id === product.id) === index).map(berryWords);
  const match: Match = "question" in input
    ? matchQuestion(input.question, berries, today)
    : { kind: "topic", key: input.topic, productId: input.productId, found: [] };
  return buildAnswer(match, facts);
}
