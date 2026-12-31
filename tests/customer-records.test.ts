import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, it } from "vitest";
import * as schema from "@/db/schema";
import { CUSTOMER_RECORDS } from "@/domain/customer-records";

/** Tables that hold nothing about a customer. */
const NOTHING_ABOUT_A_CUSTOMER = [
  "shops", "storefront_theme_versions", "order_sources", "fulfillment_locations", "shop_payment_methods",
  "users", "auth_users", "auth_sessions", "auth_accounts", "auth_verifications", "user_permissions",
  // Which colleague watches the chat on a day (#1202).
  "inbox_watch",
  "products", "seasons", "harvest_seasons", "media_assets", "media_attachments", "packages", "availability",
  // Usual prices of a berry, with no person (#1188).
  "picker_prices",
  // A trip has a day, a place and prices, with no person (#1189).
  "picking_trips",
  // They name people by ID only (#742).
  "audit_entries", "notification_reads",
  // A visitor is a hash with a key that lasts a day, and no customer (#1194).
  "request_limits", "request_limit_keys",
  // Totals of a day, without visitors (#1252).
  "page_visit_counts",
  // The website chat itself, not a person (#1201).
  "channel_accounts",
  // How often the chat met each topic a day, with no visitor (#1199).
  "chat_daily_counts",
  // The answers that staff wrote for the chat, and single words that lead to them (#1206).
  "chat_topics",
];
/** They follow their order, which stays after an erase. Personal details in old orders are #1267. */
const FOLLOWS_THE_ORDER = ["order_notes", "order_payments", "notifications", "outbox_jobs"];
/** They follow their contact in `channel_contacts`, which erasing deletes and joining moves (#1201). */
const FOLLOWS_THE_CONTACT = ["conversations", "messages", "conversation_orders", "conversation_reads"];
/** They follow their place in line and their conversation: the database deletes them with either (#1207). */
const FOLLOWS_THE_PLACE = ["waiting_list_refused_links"];
/**
 * People who may also be customers, with their private link (`pickers.link_token`, #1190), and their answers to trips (#1189),
 * kept apart on purpose: erasing or joining a customer never touches them, even with the
 * same phone number (#1185). A request to delete everything is looked up in both ([pickers](docs/product/pickers.md)).
 */
const KEPT_APART = ["pickers", "picking_trip_answers", "berry_purchases"];
/**
 * Free text without a customer, deleted after 30 days: questions the chat did not understand (#1199). Names and numbers are
 * taken out first, but a name written in lowercase can stay, so an erase cannot find it and the cleanup removes it instead.
 */
const FREE_TEXT_DELETED_AFTER_30_DAYS = ["chat_unknown_questions"];

const tables = Object.values(schema as Record<string, unknown>).filter((value): value is SQLiteTable => is(value, SQLiteTable));

// A place in line has no customer ID, only a phone number (#1195). So a new table must be sorted by a person, not found by its links.
it("says for every table what erasing and joining customers do with it (#1194)", () => {
  const sorted = ["customers", ...Object.keys(CUSTOMER_RECORDS), ...NOTHING_ABOUT_A_CUSTOMER, ...FOLLOWS_THE_ORDER, ...FOLLOWS_THE_CONTACT, ...FOLLOWS_THE_PLACE, ...KEPT_APART, ...FREE_TEXT_DELETED_AFTER_30_DAYS];
  expect(sorted.toSorted(), "Add a new table to CUSTOMER_RECORDS in src/domain/customer-records.ts, or to a list in this test when it holds nothing about a customer").toEqual(tables.map(getTableName).toSorted());
});

it("has every table that links to a customer among the records", () => {
  const linked = tables.filter((table) => getTableConfig(table).foreignKeys.some((key) => getTableName(key.reference().foreignTable) === "customers")).map(getTableName);
  expect(linked).toContain("customer_second_names");
  expect(linked.filter((name) => !Object.hasOwn(CUSTOMER_RECORDS, name))).toEqual([]);
});
