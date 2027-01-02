import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const shops = sqliteTable("shops", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  nameFi: text("name_fi").notNull(),
  nameEn: text("name_en").notNull(),
  timezone: text("timezone").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  pickupNameFi: text("pickup_name_fi").notNull(),
  pickupNameEn: text("pickup_name_en").notNull(),
  pickupAddress: text("pickup_address").notNull(),
  pickupInstructionsFi: text("pickup_instructions_fi").notNull(),
  pickupInstructionsEn: text("pickup_instructions_en").notNull(),
  pickupTime: text("pickup_time").notNull().default("20:00"),
  sameDayCutoffEnabled: integer("same_day_cutoff_enabled", { mode: "boolean" }).notNull().default(false),
  sameDayCutoffTime: text("same_day_cutoff_time").notNull().default("15:00"),
  /** Days after completion that refunds need no override; 0 = off (no limit). See `src/domain/refund-window.ts`. */
  refundWindowDays: integer("refund_window_days").notNull().default(0),
  /** Who is a VIP or a regular; a null period is all time. See `src/domain/customer-levels.ts`. */
  customerLevelPeriodMonths: integer("customer_level_period_months").default(24),
  vipMinOrders: integer("vip_min_orders").notNull().default(5),
  vipMinVolumeMl: integer("vip_min_volume_ml").notNull().default(50000),
  regularMinOrders: integer("regular_min_orders").notNull().default(3),
  /** Two letters, such as FI: the country of a phone number without a code. See `src/domain/phone-number.ts`. */
  country: text("country").notNull().default("FI"),
  /** Filled in on new deliveries, for staff and customers; empty for none. */
  usualCity: text("usual_city").notNull().default("Pori"),
  contactPhone: text("contact_phone").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  contactHours: text("contact_hours").notNull().default(""),
  businessName: text("business_name"),
  businessId: text("business_id"),
  logoUrl: text("logo_url"),
  faviconUrl: text("favicon_url"),
  /** Read both through `storefrontAppearance`: a release can meet a look or a theme that it does not know. */
  storefrontLook: text("storefront_look").notNull().default("classic"),
  storefrontTheme: text("storefront_theme").notNull().default("forest-harvest"),
  reviewsVisible: integer("reviews_visible", { mode: "boolean" }).notNull().default(true),
  howItWorksVisible: integer("how_it_works_visible", { mode: "boolean" }).notNull().default(true),
  aboutUsVisible: integer("about_us_visible", { mode: "boolean" }).notNull().default(true),
  /** Whether customers may join the waiting list (#1195). Off until Settings has its tick (#1196); staff use the list either way. */
  waitingListVisible: integer("waiting_list_visible", { mode: "boolean" }).notNull().default(false),
  /** Whether the page "Become a picker" and its form are open (#1186). Off until the owner turns it on; a value that cannot be read counts as off. */
  pickersVisible: integer("pickers_visible", { mode: "boolean" }).notNull().default(false),
  /** Whether openings of the shop's pages are counted (#1252). Off until the owner turns it on. */
  visitCountingEnabled: integer("visit_counting_enabled", { mode: "boolean" }).notNull().default(false),
  /** Whether customers may ask the website chat (#1199). Off until staff turn it on in Settings, Website chat. */
  chatEnabled: integer("chat_enabled", { mode: "boolean" }).notNull().default(false),
  /** Whether customers may write to staff in the chat (#1205). Only while `chat_enabled` is on; staff can always finish. Off until Settings has its tick. */
  chatStaffEnabled: integer("chat_staff_enabled", { mode: "boolean" }).notNull().default(false),
  /** Whether customers may reserve in the chat (#1210). Only while `chat_enabled` is on. Off until Settings has its tick. */
  chatOrdersEnabled: integer("chat_orders_enabled", { mode: "boolean" }).notNull().default(false),
  /** When staff usually answer, as the customer reads it before and after writing to them (#1206). */
  chatPromiseFi: text("chat_promise_fi").notNull().default("Vastaamme yleensä saman päivän aikana."),
  chatPromiseEn: text("chat_promise_en").notNull().default("We usually answer the same day."),
  /** When staff answer the chat: weekdays 1 to 7 from Monday, and a time from and to (#1438). Waiting counts only then. See `src/domain/answer-hours.ts`. */
  chatAnswerDays: text("chat_answer_days").notNull().default("1234567"),
  chatAnswerFrom: text("chat_answer_from").notNull().default("08:00"),
  chatAnswerTo: text("chat_answer_to").notNull().default("20:00"),
  /** Whether the private links of orders work (#1217). Off until Settings has its tick (#1218). */
  orderPageVisible: integer("order_page_visible", { mode: "boolean" }).notNull().default(false),
  /** What the two quality levels mean; pickers read them next to the price (#1188). See `src/domain/picker-prices.ts`. */
  pickerCleanFi: text("picker_clean_fi").notNull().default("Kypsiä ja ehjiä, ei juuri lehtiä."),
  pickerCleanEn: text("picker_clean_en").notNull().default("Ripe and whole, almost no leaves."),
  pickerNeedsCleaningFi: text("picker_needs_cleaning_fi").notNull().default("Hyviä marjoja, mukana lehtiä tai raakoja marjoja."),
  pickerNeedsCleaningEn: text("picker_needs_cleaning_en").notNull().default("Good berries, with some leaves or unripe ones."),
  ratingAvg: real("rating_avg").notNull().default(5.0),
  reviewCount: integer("review_count").notNull().default(0),
  starDistributionJson: text("star_distribution_json").notNull().default('{"5":0,"4":0,"3":0,"2":0,"1":0}'),
});

export const storefrontThemeVersions = sqliteTable(
  "storefront_theme_versions",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    version: integer("version").notNull(),
    lookKey: text("look_key").notNull().default("classic"),
    themeKey: text("theme_key").notNull(),
    status: text("status", { enum: ["DRAFT", "PUBLISHED", "SUPERSEDED", "DISCARDED"] }).notNull().default("DRAFT"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    publishedBy: text("published_by"),
    publishedAt: text("published_at"),
  },
  (table) => [
    uniqueIndex("storefront_theme_versions_shop_version_unique").on(table.shopId, table.version),
    index("storefront_theme_versions_shop_status_idx").on(table.shopId, table.status, table.updatedAt),
  ],
);

export const orderSources = sqliteTable("order_sources", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  key: text("key").notNull(),
  labelFi: text("label_fi").notNull(),
  labelEn: text("label_en").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("order_sources_shop_key_unique").on(table.shopId, table.key), index("order_sources_shop_active_idx").on(table.shopId, table.active, table.sortOrder)]);

export const fulfillmentLocations = sqliteTable("fulfillment_locations", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  type: text("type", { enum: ["PICKUP", "DELIVERY_ORIGIN"] }).notNull(),
  nameFi: text("name_fi").notNull(),
  nameEn: text("name_en").notNull(),
  address: text("address").notNull(),
  instructionsFi: text("instructions_fi").notNull().default(""),
  instructionsEn: text("instructions_en").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("fulfillment_locations_shop_type_idx").on(table.shopId, table.type, table.active)]);

export const customers = sqliteTable(
  "customers",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    name: text("name").notNull(),
    mobile: text("mobile"),
    email: text("email"),
    matchStatus: text("match_status", { enum: ["ACTIVE", "CONFLICT_REVIEW"] }).notNull().default("ACTIVE"),
    marketingConsent: integer("marketing_consent", { mode: "boolean" }).notNull().default(false),
    marketingConsentStatus: text("marketing_consent_status", { enum: ["NOT_CONSENTED", "CONSENTED", "REVOKED"] }).notNull().default("NOT_CONSENTED"),
    marketingConsentAt: text("marketing_consent_at"),
    marketingConsentSource: text("marketing_consent_source", { enum: ["ORDER_FORM", "ADMIN", "MANUAL"] }),
    marketingConsentUpdatedBy: text("marketing_consent_updated_by"),
    notes: text("notes"),
    facebookProfile: text("facebook_profile"),
    streetAddress: text("street_address"),
    postalCode: text("postal_code"),
    city: text("city"),
    preferredFulfillmentMethod: text("preferred_fulfillment_method", { enum: ["PICKUP", "DELIVERY"] }),
    preferredLanguage: text("preferred_language", { enum: ["fi", "en"] }),
    version: integer("version").notNull().default(1),
    consentVersion: integer("consent_version").notNull().default(1),
    contactConfirmedAt: text("contact_confirmed_at"),
    contactConfirmedBy: text("contact_confirmed_by"),
    contactConfirmationChannel: text("contact_confirmation_channel"),
    contactConfirmationNote: text("contact_confirmation_note"),
    contactConfirmationExpiresAt: text("contact_confirmation_expires_at"),
    retentionHoldUntil: text("retention_hold_until"),
    retentionHoldReason: text("retention_hold_reason"),
    retentionHoldSetBy: text("retention_hold_set_by"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("customers_shop_mobile_idx").on(table.shopId, table.mobile), index("customers_shop_email_idx").on(table.shopId, table.email)],
);

/** Two customers that staff decided are different people. The smaller ID is always `customerAId`. */
export const customerDistinctPairs = sqliteTable(
  "customer_distinct_pairs",
  {
    shopId: text("shop_id").notNull().references(() => shops.id),
    customerAId: text("customer_a_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    customerBId: text("customer_b_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    decidedBy: text("decided_by").notNull(),
    decidedAt: text("decided_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.shopId, table.customerAId, table.customerBId] })],
);

/** Other people who order as this customer, such as a couple with one phone number (#1175). Personal data like `customers.name`: erased with it, and never shown on the website. */
export const customerSecondNames = sqliteTable(
  "customer_second_names",
  {
    shopId: text("shop_id").notNull().references(() => shops.id),
    customerId: text("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.shopId, table.customerId, table.name] })],
);

/**
 * People who want to pick berries with the shop (#1182). Kept apart from `customers`, even for the same person.
 * `mobile` is saved as `readPhone` saves it, so one number in any way of typing is one picker.
 */
export const pickers = sqliteTable(
  "pickers",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    name: text("name").notNull(),
    mobile: text("mobile").notNull(),
    town: text("town").notNull(),
    weekdays: integer("weekdays", { mode: "boolean" }).notNull().default(false),
    evenings: integer("evenings", { mode: "boolean" }).notNull().default(false),
    weekends: integer("weekends", { mode: "boolean" }).notNull().default(false),
    hasCar: integer("has_car", { mode: "boolean" }).notNull(),
    experience: text("experience", { enum: ["OFTEN", "SOMETIMES", "NEVER"] }).notNull(),
    /** What the person wrote in the shop's form. */
    message: text("message"),
    /** Only for the admin. The picker never sees it. */
    note: text("note"),
    /** The language of the shop's form, `fi` or `en`. Empty for a person added in the admin (#1186). */
    language: text("language", { enum: ["fi", "en"] }),
    /** The answers of a later sign-up from the same number, waiting until staff use or keep the old ones (#1186). */
    pendingAnswersJson: text("pending_answers_json"),
    /** When the last sign-up from the same number came. The 12 months of the privacy notice start again from it. */
    pendingAt: text("pending_at"),
    /** The request key of the last sign-up from the shop's form, so sending again never signs up twice. */
    applicationKey: text("application_key"),
    status: text("status", { enum: ["NEW", "CALLED", "TEAM", "DECLINED"] }).notNull().default("NEW"),
    /** The secret of the picker's private link (#1190, ADR-0028). Only `src/domain/picker-links.ts` reads or writes it; empty without a link. */
    linkToken: text("link_token"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("pickers_shop_mobile_unique").on(table.shopId, table.mobile),
    uniqueIndex("pickers_link_token_unique").on(table.linkToken),
    uniqueIndex("pickers_shop_application_key_unique").on(table.shopId, table.applicationKey),
    index("pickers_shop_status_idx").on(table.shopId, table.status),
    check("pickers_valid_status", sql`${table.status} IN ('NEW', 'CALLED', 'TEAM', 'DECLINED')`),
    check("pickers_valid_experience", sql`${table.experience} IN ('OFTEN', 'SOMETIMES', 'NEVER')`),
  ],
);

/**
 * Places in line for a full day (#1195). A place has no customer: "saved customer" is worked out from `phone`, which is
 * saved as `normalizeMobile` saves it. The place in line, the view and "passed" are worked out on reading, never saved.
 */
export const waitingListEntries = sqliteTable(
  "waiting_list_entries",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id),
    packageId: text("package_id").notNull().references(() => packages.id),
    quantity: integer("quantity").notNull(),
    /** The litres the person asked for, which stay when staff change the size (#1369). Empty for a place from before that. */
    requestedMl: integer("requested_ml"),
    /** Empty only for "tell me when it starts" (#1209). */
    fulfillmentDate: text("fulfillment_date"),
    /** The one harvest a place without a day waits in. It never moves to another; `forgetPlacesIn` deletes it with the harvest (#1209). */
    harvestId: text("harvest_id").references(() => harvestSeasons.id),
    /** Without a day and without a harvest: the last sale date of the berry when the customer asked. It never changes. */
    waitsThrough: text("waits_through"),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    language: text("language", { enum: ["fi", "en"] }).notNull(),
    /** The last question to this person. */
    askedAt: text("asked_at"),
    noAnswerAt: text("no_answer_at"),
    askedVia: text("asked_via", { enum: ["CHAT", "TEXT", "WHATSAPP", "PHONE"] }),
    askedOtherDay: integer("asked_other_day", { mode: "boolean" }).notNull().default(false),
    askedMessageId: text("asked_message_id"),
    /** Closed, with or without an order. */
    archivedAt: text("archived_at"),
    orderId: text("order_id").references(() => orders.id, { onDelete: "set null" }),
    /** Set only when it is certain that it is the same person (#1207). */
    conversationId: text("conversation_id"),
    source: text("source", { enum: ["WEBSITE", "PHONE", "SMS", "WHATSAPP", "FACEBOOK", "OTHER"] }).notNull(),
    /** Empty for a customer. */
    createdBy: text("created_by"),
    idempotencyKey: text("idempotency_key").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("waiting_list_entries_shop_idempotency_unique").on(table.shopId, table.idempotencyKey),
    // SQLite treats empty dates as different, so this does not stop two open places without a day: `savePlace` does (#1209).
    uniqueIndex("waiting_list_entries_open_place_unique").on(table.shopId, table.phone, table.productId, table.fulfillmentDate).where(sql`${table.archivedAt} is null`),
    index("waiting_list_entries_shop_phone_idx").on(table.shopId, table.phone),
    index("waiting_list_entries_shop_product_date_idx").on(table.shopId, table.productId, table.fulfillmentDate),
    check("waiting_list_entries_positive_quantity", sql`${table.quantity} > 0`),
  ],
);

/** What the shop usually pays a picker for one litre of a berry, by quality level (#1188). A trip copies these; changing them never touches a trip or a purchase. */
export const pickerPrices = sqliteTable(
  "picker_prices",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    /** Cents for one litre; empty until written. */
    cleanCents: integer("clean_cents"),
    /** Empty: the shop buys only clean berries of this kind. */
    needsCleaningCents: integer("needs_cleaning_cents"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("picker_prices_shop_product_unique").on(table.shopId, table.productId),
    check("picker_prices_valid", sql`(${table.cleanCents} IS NULL OR ${table.cleanCents} BETWEEN 1 AND 10000) AND (${table.needsCleaningCents} IS NULL OR (${table.cleanCents} IS NOT NULL AND ${table.needsCleaningCents} BETWEEN 1 AND ${table.cleanCents}))`),
  ],
);

/** A day of picking one berry with the team (#1189). Its prices are its own copy of the usual ones, made when the trip is made. */
export const pickingTrips = sqliteTable(
  "picking_trips",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id),
    /** The shop's day, such as 2027-08-07. */
    businessDate: text("business_date").notNull(),
    /** In the shop's time zone, such as 09:00. */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** Only where to meet. The forest is told on the day. */
    meetingPlace: text("meeting_place").notNull(),
    places: integer("places").notNull(),
    cleanCents: integer("clean_cents").notNull(),
    /** Empty: the shop buys only clean berries on this trip. */
    needsCleaningCents: integer("needs_cleaning_cents"),
    status: text("status", { enum: ["PLANNED", "CANCELLED"] }).notNull().default("PLANNED"),
    cancelledAt: text("cancelled_at"),
    idempotencyKey: text("idempotency_key").notNull(),
    /** Only a change of the trip raises it, never an answer. */
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("picking_trips_shop_idempotency_unique").on(table.shopId, table.idempotencyKey),
    index("picking_trips_shop_date_idx").on(table.shopId, table.businessDate),
    check("picking_trips_valid_status", sql`${table.status} IN ('PLANNED', 'CANCELLED')`),
    check("picking_trips_valid_places", sql`${table.places} BETWEEN 1 AND 99`),
    check("picking_trips_valid_time", sql`${table.startTime} < ${table.endTime}`),
    check("picking_trips_valid_prices", sql`${table.cleanCents} BETWEEN 1 AND 10000 AND (${table.needsCleaningCents} IS NULL OR ${table.needsCleaningCents} BETWEEN 1 AND ${table.cleanCents})`),
  ],
);

/**
 * One picker's answer to one trip (#1189), written by staff after a call, and by the picker's own page later (#1190).
 * `agreed*` is what the person said yes to. Coming and Asked again both hold a place.
 */
export const pickingTripAnswers = sqliteTable(
  "picking_trip_answers",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    tripId: text("trip_id").notNull().references(() => pickingTrips.id, { onDelete: "cascade" }),
    pickerId: text("picker_id").notNull().references(() => pickers.id, { onDelete: "cascade" }),
    answer: text("answer", { enum: ["COMING", "NOT_COMING", "ASKED_AGAIN"] }).notNull(),
    answeredAt: text("answered_at").notNull(),
    agreedDate: text("agreed_date"),
    agreedStartTime: text("agreed_start_time"),
    agreedEndTime: text("agreed_end_time"),
    agreedPlace: text("agreed_place"),
    agreedCleanCents: integer("agreed_clean_cents"),
    agreedNeedsCleaningCents: integer("agreed_needs_cleaning_cents"),
    source: text("source", { enum: ["STAFF", "PICKER"] }).notNull(),
    /** The user who wrote it after a call; empty when the picker answered. */
    recordedBy: text("recorded_by"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("picking_trip_answers_trip_picker_unique").on(table.tripId, table.pickerId),
    index("picking_trip_answers_shop_picker_idx").on(table.shopId, table.pickerId),
    check("picking_trip_answers_valid_answer", sql`${table.answer} IN ('COMING', 'NOT_COMING', 'ASKED_AGAIN')`),
    check("picking_trip_answers_valid_source", sql`${table.source} IN ('STAFF', 'PICKER')`),
  ],
);

/**
 * Berries bought from a picker (#1191): what was checked, measured and paid. A record is never deleted or changed: a wrong
 * one is cancelled and written again. No foreign key cascades, so nothing can take a purchase with it.
 */
export const berryPurchases = sqliteTable(
  "berry_purchases",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    /** With `recordNumber` the number people read, such as 2027-014: the shop's year when it was written, and a running number in it. Never used again. */
    recordYear: integer("record_year").notNull(),
    recordNumber: integer("record_number").notNull(),
    /** Empty after the picker was deleted: the details of a former picker go, and the purchase stays (#1191). */
    pickerId: text("picker_id").references(() => pickers.id),
    /** The name when it was written. It stays as long as the purchase, for the bookkeeping. */
    sellerName: text("seller_name").notNull(),
    /** Empty: picked alone, not on a trip. */
    tripId: text("trip_id").references(() => pickingTrips.id),
    productId: text("product_id").notNull().references(() => products.id),
    /** The day of the berries: the trip's day, or the chosen one. */
    businessDate: text("business_date").notNull(),
    cleanMl: integer("clean_ml").notNull(),
    needsCleaningMl: integer("needs_cleaning_ml").notNull(),
    /** Cents for one litre, copied from the trip or the usual price. */
    cleanPriceCents: integer("clean_price_cents").notNull(),
    needsCleaningPriceCents: integer("needs_cleaning_price_cents"),
    totalCents: integer("total_cents").notNull(),
    /** The user who checked the berries and wrote the litres. */
    recordedBy: text("recorded_by").notNull(),
    /** When it was marked as paid, the day the money moved, how, and by whom. A cancelled record keeps them. */
    paidAt: text("paid_at"),
    paidOn: text("paid_on"),
    paidMethod: text("paid_method", { enum: ["MOBILEPAY", "CASH", "BANK_TRANSFER"] }),
    paidBy: text("paid_by"),
    cancelledAt: text("cancelled_at"),
    cancelledBy: text("cancelled_by"),
    /** Only for the admin. The picker never sees it. */
    cancelReason: text("cancel_reason"),
    idempotencyKey: text("idempotency_key").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("berry_purchases_shop_number_unique").on(table.shopId, table.recordYear, table.recordNumber),
    uniqueIndex("berry_purchases_shop_idempotency_unique").on(table.shopId, table.idempotencyKey),
    uniqueIndex("berry_purchases_open_trip_picker_unique").on(table.tripId, table.pickerId).where(sql`${table.cancelledAt} is null`),
    index("berry_purchases_shop_picker_idx").on(table.shopId, table.pickerId),
    index("berry_purchases_shop_date_idx").on(table.shopId, table.businessDate),
    check("berry_purchases_valid_litres", sql`${table.cleanMl} >= 0 AND ${table.needsCleaningMl} >= 0 AND ${table.cleanMl} + ${table.needsCleaningMl} > 0`),
    check("berry_purchases_positive_total", sql`${table.totalCents} > 0`),
  ],
);

export const reviews = sqliteTable(
  "reviews",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    customerId: text("customer_id").references(() => customers.id),
    orderId: text("order_id").references(() => orders.id),
    productId: text("product_id").references(() => products.id),
    displayName: text("display_name").notNull(),
    reviewerName: text("reviewer_name"),
    isAnonymous: integer("is_anonymous", { mode: "boolean" }).notNull().default(false),
    publicNameConsentAt: text("public_name_consent_at"),
    publicNameConsentSource: text("public_name_consent_source"),
    publicNameConsentNote: text("public_name_consent_note"),
    publicNameConsentBy: text("public_name_consent_by"),
    contact: text("contact"),
    rating: integer("rating").notNull(),
    originalText: text("original_text").notNull(),
    displayText: text("display_text"),
    source: text("source", { enum: ["PUBLIC_FORM", "MANUAL_IMPORT", "ORDER_LINK"] }).notNull().default("PUBLIC_FORM"),
    status: text("status", { enum: ["PENDING", "PENDING_CONFIRMATION", "APPROVED", "REJECTED", "HIDDEN", "ARCHIVED"] }).notNull().default("PENDING"),
    publicationAcknowledgement: integer("publication_acknowledgement", { mode: "boolean" }).notNull().default(false),
    acknowledgementSource: text("acknowledgement_source"),
    acknowledgedAt: text("acknowledged_at"),
    verifiedBuyer: integer("verified_buyer", { mode: "boolean" }).notNull().default(false),
    verificationType: text("verification_type", { enum: ["DIGITAL_ORDER", "HISTORICAL_MATCH", "STAFF_MANUAL", "UNVERIFIED"] }).notNull().default("UNVERIFIED"),
    featured: integer("featured", { mode: "boolean" }).notNull().default(false),
    featuredUntil: text("featured_until"),
    moderationReason: text("moderation_reason"),
    rejectionReason: text("rejection_reason", { enum: ["SPAM", "PROFANITY", "UNRELATED", "COMPETITOR", "OTHER"] }),
    moderatedBy: text("moderated_by"),
    moderatedAt: text("moderated_at"),
    sellerReplyText: text("seller_reply_text"),
    sellerRepliedAt: text("seller_replied_at"),
    sellerRepliedBy: text("seller_replied_by"),
    fulfillmentDate: text("fulfillment_date"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("reviews_shop_status_idx").on(table.shopId, table.status, table.createdAt), index("reviews_shop_featured_idx").on(table.shopId, table.featured, table.featuredUntil)],
);

export const shopPaymentMethods = sqliteTable(
  "shop_payment_methods",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    method: text("method", { enum: ["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"] }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    instructionsFi: text("instructions_fi"),
    instructionsEn: text("instructions_en"),
    merchantDetailsJson: text("merchant_details_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("shop_payment_methods_unique").on(table.shopId, table.method)],
);

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    username: text("username"),
    email: text("email"),
    mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
    temporaryPasswordIssuedAt: text("temporary_password_issued_at"),
    temporaryPasswordExpiresAt: text("temporary_password_expires_at"),
    displayName: text("display_name").notNull(),
    role: text("role", { enum: ["ADMIN", "MANAGER", "STAFF", "CONTENT_CREATOR"] }).notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    /** Outlives the sessions, which are deleted at sign-out. Null until the person is first seen (#958). */
    lastSeenAt: text("last_seen_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

// Better Auth owns credential/session state; the shop RBAC users table remains
// the application membership and authorization boundary. The stable user ID
// mapping is enforced by provisioning and readiness checks.
export const authUsers = sqliteTable("auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const authSessions = sqliteTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => authUsers.id),
    lastActivityAt: integer("last_activity_at", { mode: "timestamp_ms" }),
  },
  (table) => [index("auth_sessions_user_id_idx").on(table.userId)]
);

export const authAccounts = sqliteTable("auth_accounts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => authUsers.id),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const authVerifications = sqliteTable("auth_verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const userPermissions = sqliteTable(
  "user_permissions",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    userId: text("user_id").notNull().references(() => users.id),
    permission: text("permission").notNull(),
    granted: integer("granted", { mode: "boolean" }).notNull().default(true),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("user_permissions_user_code_unique").on(table.userId, table.permission)],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    code: text("code").notNull(),
    slug: text("slug").notNull(),
    nameFi: text("name_fi").notNull(),
    nameEn: text("name_en").notNull(),
    descriptionFi: text("description_fi").notNull().default(""),
    descriptionEn: text("description_en").notNull().default(""),
    availableFrom: text("available_from").notNull(),
    availableThrough: text("available_through").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    showOnHomepage: integer("show_on_homepage", { mode: "boolean" }).notNull().default(true),
    showOnReserve: integer("show_on_reserve", { mode: "boolean" }).notNull().default(true),
    /** Out of season: keep the product on the pages above, or hide it until its next harvest is active (#1066). */
    offSeasonDisplay: text("off_season_display", { enum: ["SHOW", "HIDE"] }).notNull().default("SHOW"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** One colour per product in every admin list and chart. Listed in the order products without a berry colour of their own take them. */
    color: text("color", { enum: ["teal", "green", "brown", "slate", "amber", "pink", "red", "blue"] }),
  },
  (table) => [
    uniqueIndex("products_shop_code_unique").on(table.shopId, table.code),
    index("products_shop_sort_idx").on(table.shopId, table.active, table.sortOrder),
    check("products_valid_window", sql`${table.availableFrom} <= ${table.availableThrough}`),
  ],
);

/** A shop-wide named season. Each product joins it through one harvest_seasons row (its assignment). */
export const seasons = sqliteTable(
  "seasons",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    nameFi: text("name_fi").notNull(),
    nameEn: text("name_en").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    status: text("status", { enum: ["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] }).notNull().default("UPCOMING"),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    archivedAt: text("archived_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("seasons_shop_start_idx").on(table.shopId, table.startDate),
    check("seasons_valid_window", sql`${table.startDate} <= ${table.endDate}`),
    check("seasons_valid_status", sql`${table.status} IN ('UPCOMING', 'ACTIVE', 'PAUSED', 'COMPLETED')`),
  ],
);

/**
 * A product's harvest assignment: its inclusive window, status and target. `id` is the assignment ID that
 * `orders.season_id` and `availability.season_id` store. Triggers in drizzle/0052 and 0053
 * keep `shared_season_id` and the product in the same shop, the status known and the target positive.
 */
export const harvestSeasons = sqliteTable(
  "harvest_seasons",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id),
    sharedSeasonId: text("shared_season_id").references(() => seasons.id),
    nameFi: text("name_fi").notNull(),
    nameEn: text("name_en").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    status: text("status", { enum: ["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"] }).notNull().default("UPCOMING"),
    targetVolumeMl: integer("target_volume_ml"),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    archivedAt: text("archived_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("harvest_seasons_shop_product_idx").on(table.shopId, table.productId, table.startDate),
    uniqueIndex("harvest_seasons_shop_season_product_unique")
      .on(table.shopId, table.sharedSeasonId, table.productId)
      .where(sql`${table.sharedSeasonId} IS NOT NULL`),
    check("harvest_seasons_valid_window", sql`${table.startDate} <= ${table.endDate}`),
  ],
);

export const mediaAssets = sqliteTable(
  "media_assets",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    url: text("url").notNull(),
    pathname: text("pathname").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    altFi: text("alt_fi").notNull(),
    altEn: text("alt_en").notNull(),
    captionFi: text("caption_fi").notNull().default(""),
    captionEn: text("caption_en").notNull().default(""),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("media_assets_shop_idx").on(table.shopId)],
);

export const mediaAttachments = sqliteTable(
  "media_attachments",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    assetId: text("asset_id").notNull().references(() => mediaAssets.id),
    productId: text("product_id").references(() => products.id),
    pageKey: text("page_key"),
    sortOrder: integer("sort_order").notNull().default(0),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("media_attachments_product_idx").on(table.shopId, table.productId, table.sortOrder)],
);

export const packages = sqliteTable(
  "packages",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id),
    labelFi: text("label_fi").notNull(),
    labelEn: text("label_en").notNull(),
    volumeMl: integer("volume_ml").notNull(),
    priceCents: integer("price_cents").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("packages_shop_product_idx").on(table.shopId, table.productId),
    check("packages_positive_volume", sql`${table.volumeMl} > 0`),
    check("packages_nonnegative_price", sql`${table.priceCents} >= 0`),
  ],
);

export const availability = sqliteTable(
  "availability",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    productId: text("product_id").notNull().references(() => products.id),
    /** Same shop and product as the harvest (drizzle/0053 triggers). */
    seasonId: text("season_id").references(() => harvestSeasons.id),
    businessDate: text("business_date").notNull(),
    capacityMl: integer("capacity_ml").notNull(),
    reservedMl: integer("reserved_ml").notNull().default(0),
    acceptsOrders: integer("accepts_orders", { mode: "boolean" }).notNull().default(true),
    cutoffOverride: text("cutoff_override", { enum: ["OPEN", "CLOSED"] }),
    manualSoldOut: integer("manual_sold_out", { mode: "boolean" }).notNull().default(false),
    manualSoldOutReason: text("manual_sold_out_reason"),
    /** Set only when a product-window contraction closed this date; marks it eligible for automatic reopening (#492). */
    closedByProductWindow: integer("closed_by_product_window", { mode: "boolean" }).notNull().default(false),
    version: integer("version").notNull().default(1),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("availability_shop_product_season_date_unique").on(
      table.shopId,
      table.productId,
      table.seasonId,
      table.businessDate,
    ).where(sql`${table.seasonId} IS NOT NULL`),
    uniqueIndex("availability_shop_product_legacy_date_unique").on(
      table.shopId,
      table.productId,
      table.businessDate,
    ).where(sql`${table.seasonId} IS NULL`),
    index("availability_shop_date_idx").on(table.shopId, table.businessDate),
    check("availability_nonnegative_capacity", sql`${table.capacityMl} >= 0`),
    check("availability_reserved_in_range", sql`${table.reservedMl} >= 0 AND ${table.reservedMl} <= ${table.capacityMl}`),
  ],
);

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    publicReference: text("public_reference").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    idempotencyFingerprint: text("idempotency_fingerprint"),
    productId: text("product_id").notNull().references(() => products.id),
    packageId: text("package_id").notNull().references(() => packages.id),
    customerId: text("customer_id").references(() => customers.id),
    /** Same shop and product as the harvest (drizzle/0053 triggers). */
    seasonId: text("season_id").references(() => harvestSeasons.id),
    /** Reviewed reporting credit for an order whose `seasonId` is null or wrong for reporting; never used for capacity. Same shop and product (drizzle/0052 triggers). */
    reportingAssignmentId: text("reporting_assignment_id").references(() => harvestSeasons.id),
    productNameFi: text("product_name_fi").notNull(),
    productNameEn: text("product_name_en").notNull(),
    packageLabelFi: text("package_label_fi").notNull(),
    packageLabelEn: text("package_label_en").notNull(),
    quantity: integer("quantity").notNull(),
    volumeMl: integer("volume_ml").notNull(),
    itemSubtotalCents: integer("item_subtotal_cents").notNull(),
    deliveryFeeCents: integer("delivery_fee_cents"),
    finalTotalCents: integer("final_total_cents"),
    fulfillmentDate: text("fulfillment_date").notNull(),
    fulfillmentMethod: text("fulfillment_method", { enum: ["PICKUP", "DELIVERY"] }).notNull(),
    customerName: text("customer_name").notNull(),
    mobile: text("mobile"),
    email: text("email"),
    streetAddress: text("street_address"),
    postalCode: text("postal_code"),
    city: text("city"),
    pickupName: text("pickup_name"),
    pickupAddress: text("pickup_address"),
    pickupInstructions: text("pickup_instructions"),
    pickupTime: text("pickup_time"),
    pickupLocationSnapshotJson: text("pickup_location_snapshot_json"),
    deliveryOriginSnapshotJson: text("delivery_origin_snapshot_json"),
    notes: text("notes"),
    facebookProfile: text("facebook_profile"),
    orderSource: text("order_source").notNull().default("WEBSITE"),
    /** Where on the website a customer made it: `CHAT` (#1210), null on the reservation page and for staff's orders. Only the server sets it. */
    entryPoint: text("entry_point", { enum: ["CHAT"] }),

    historicalEntry: integer("historical_entry", { mode: "boolean" }).notNull().default(false),
    /** An admin made it to try the shop (#1509). Set only when the order is made; it never changes. Read `realOrder` in `src/domain/test-orders.ts` before you count orders. */
    isTest: integer("is_test", { mode: "boolean" }).notNull().default(false),
    statusReason: text("status_reason"),
    contactedAt: text("contacted_at"),
    contactedBy: text("contacted_by"),
    contactChannel: text("contact_channel"),
    /** When the customer asked on the order's page to cancel (#1221). Staff who keep the order clear it. Read it with `asksToCancel`: it stays on an order that moved on or ended. */
    cancelAskedAt: text("cancel_asked_at"),
    fulfillmentStartedAt: text("fulfillment_started_at"),
    readyAt: text("ready_at"),
    dispatchedAt: text("dispatched_at"),
    completedAt: text("completed_at"),
    pickupConfirmedAt: text("pickup_confirmed_at"),
    pickupConfirmedBy: text("pickup_confirmed_by"),
    locale: text("locale", { enum: ["fi", "en"] }).notNull(),
    status: text("status", { enum: ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "PICKED_UP", "DELIVERED", "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW", "REFUNDED"] }).notNull().default("NEW"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    archivedAt: text("archived_at"),
    archivedBy: text("archived_by"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("orders_shop_reference_unique").on(table.shopId, table.publicReference),
    uniqueIndex("orders_shop_idempotency_unique").on(table.shopId, table.idempotencyKey),
    index("orders_shop_created_idx").on(table.shopId, table.createdAt),
    index("orders_shop_archived_idx").on(table.shopId, table.archived),
    index("orders_shop_reporting_assignment_idx").on(table.shopId, table.reportingAssignmentId),
    check("orders_positive_quantity", sql`${table.quantity} > 0`),
    check("orders_positive_volume", sql`${table.volumeMl} > 0`),
    check("orders_nonnegative_subtotal", sql`${table.itemSubtotalCents} >= 0`),
  ],
);

export const orderNotes = sqliteTable(
  "order_notes",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    orderId: text("order_id").notNull().references(() => orders.id),
    body: text("body").notNull(),
    actor: text("actor").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("order_notes_shop_order_idx").on(table.shopId, table.orderId, table.createdAt)],
);

export const orderPayments = sqliteTable(
  "order_payments",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    orderId: text("order_id").notNull().references(() => orders.id),
    amountCents: integer("amount_cents").notNull(),
    kind: text("kind", { enum: ["PAYMENT", "REFUND"] }).notNull().default("PAYMENT"),
    method: text("method", { enum: ["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"] }).notNull(),
    reference: text("reference"),
    recordedAt: text("recorded_at").notNull(),
    actor: text("actor").notNull(),
    /** Retry key of the dialog that recorded it (#791); null on rows from before it and on historical-entry payments. */
    idempotencyKey: text("idempotency_key"),
  },
  (table) => [
    uniqueIndex("order_payments_shop_idempotency_unique").on(table.shopId, table.idempotencyKey),
    index("order_payments_shop_order_idx").on(table.shopId, table.orderId, table.recordedAt),
    check("order_payments_positive_amount", sql`${table.amountCents} > 0`),
  ],
);

export const outboxJobs = sqliteTable(
  "outbox_jobs",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    eventKey: text("event_key").notNull(),
    type: text("type", { enum: ["EMAIL", "AUTOMATION", "NOTIFICATION"] }).notNull(),
    payloadJson: text("payload_json").notNull(),
    status: text("status", { enum: ["PENDING", "PROCESSING", "SENT", "FAILED"] }).notNull().default("PENDING"),
    scheduledFor: text("scheduled_for").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    processedAt: text("processed_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("outbox_shop_event_unique").on(table.shopId, table.eventKey), index("outbox_due_idx").on(table.shopId, table.status, table.scheduledFor)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    eventKey: text("event_key").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    orderId: text("order_id"),
    /** The picker a `NEW_PICKER` notification opens (#1186). No foreign key: the notification is kept after the picker is deleted. */
    pickerId: text("picker_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("notifications_shop_event_unique").on(table.shopId, table.eventKey)],
);

export const notificationReads = sqliteTable(
  "notification_reads",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    notificationId: text("notification_id").notNull().references(() => notifications.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    readAt: text("read_at").notNull(),
  },
  (table) => [
    uniqueIndex("notification_reads_notification_user_unique").on(table.notificationId, table.userId),
    index("notification_reads_shop_user_read_idx").on(table.shopId, table.userId, table.readAt),
    index("notification_reads_shop_notification_idx").on(table.shopId, table.notificationId),
  ],
);

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    detailsJson: text("details_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("audit_shop_created_idx").on(table.shopId, table.createdAt)],
);

export const customerIdentityKeys = sqliteTable("customer_identity_keys", {
  id: text("id").primaryKey().notNull(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  customerId: text("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
  identifierType: text("identifier_type", { enum: ["MOBILE", "EMAIL", "FACEBOOK"] }).notNull(),
  identifierHash: text("identifier_hash").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_identity_keys_shop_identifier_unique").on(table.shopId, table.identifierType, table.identifierHash),
  index("customer_identity_keys_shop_customer_idx").on(table.shopId, table.customerId),
]);

export const orderCustomerIdentityReviews = sqliteTable("order_customer_identity_reviews", {
  id: text("id").primaryKey().notNull(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  candidateIdsJson: text("candidate_ids_json").notNull(),
  status: text("status", { enum: ["PENDING", "RESOLVED"] }).notNull().default("PENDING"),
  resolvedAt: text("resolved_at"),
  resolvedBy: text("resolved_by"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("order_customer_identity_reviews_shop_order_unique").on(table.shopId, table.orderId),
  index("order_customer_identity_reviews_shop_status_idx").on(table.shopId, table.status),
]);

/** The customer's private link to one order (#1217), at most one per order. Turning it off deletes the row; the audit log keeps who did it. See `src/domain/order-links.ts`. */
export const orderLinks = sqliteTable("order_links", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  /** Readable, because staff send the same link again. Goes in and out only through `PrivateLinkToken`, never into a log or the audit log. */
  token: text("token").notNull(),
  createdAt: text("created_at").notNull(),
  /** A user, or "public" when the customer's own reservation made it. */
  createdBy: text("created_by").notNull(),
  /** The last time staff asked for a review. It opens the form again. */
  reviewAskedAt: text("review_asked_at"),
  /** Set together with the review, and closes the form. */
  reviewSentAt: text("review_sent_at"),
}, (table) => [
  uniqueIndex("order_links_token_unique").on(table.token),
  uniqueIndex("order_links_shop_order_unique").on(table.shopId, table.orderId),
]);

/** How often one visitor sent one kind of request in one window (#1194). `visitorHash` is made with the key of `day`, so without that key nobody can work out the network address. See `src/domain/request-limits.ts`. */
export const requestLimits = sqliteTable("request_limits", {
  shopId: text("shop_id").notNull().references(() => shops.id),
  /** The shop's date. The cleanup deletes earlier days. */
  day: text("day").notNull(),
  kind: text("kind").notNull(),
  visitorHash: text("visitor_hash").notNull(),
  windowStart: text("window_start").notNull(),
  count: integer("count").notNull(),
}, (table) => [primaryKey({ columns: [table.shopId, table.day, table.kind, table.visitorHash, table.windowStart] })]);

/** How many questions the website chat got on one shop day for one topic, and how many said the answer helped (#1199). Only counts; the cleanup deletes them after 15 months. See `src/domain/chat`. */
export const chatDailyCounts = sqliteTable("chat_daily_counts", {
  shopId: text("shop_id").notNull().references(() => shops.id),
  day: text("day").notNull(),
  /** A topic of the chat, also one of the shop's own (`custom:…`), or what it did with a question that has none: `none`, `off`, `staff`, `which`, `other`, `hello`, `thanks`. */
  topic: text("topic").notNull(),
  asked: integer("asked").notNull().default(0),
  helped: integer("helped").notNull().default(0),
  notHelped: integer("not_helped").notNull().default(0),
}, (table) => [primaryKey({ columns: [table.shopId, table.day, table.topic] })]);

/**
 * Only what staff changed or added in the chat's answers (#1206); the first texts are in `src/domain/chat/words.ts`. `key` is a
 * topic, `off` for words that are not about the shop, or `custom:<id>` for the shop's own answer. A row of a built-in topic
 * is never deleted, so its version never starts again and an old open form is always noticed.
 */
export const chatTopics = sqliteTable("chat_topics", {
  shopId: text("shop_id").notNull().references(() => shops.id),
  key: text("key").notNull(),
  /** Only of an own answer; the other questions are fixed. */
  questionFi: text("question_fi"),
  questionEn: text("question_en"),
  /** Of a live topic the sentence after its facts. Empty means the original text, or no sentence. */
  answerFi: text("answer_fi"),
  answerEn: text("answer_en"),
  /** The words staff added, beside those in the code. */
  wordsJson: text("words_json").notNull().default("[]"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.shopId, table.key] })]);

/**
 * A question the chat did not understand, cleaned of numbers, email and web addresses and words that look like names (#1199).
 * The same cleaned text in the same language adds to `count`. The cleanup deletes it 30 days after `firstDay`, however often it is asked.
 */
export const chatUnknownQuestions = sqliteTable("chat_unknown_questions", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  language: text("language", { enum: ["fi", "en"] }).notNull(),
  text: text("text").notNull(),
  count: integer("count").notNull().default(1),
  /** The shop's date when it was first asked. */
  firstDay: text("first_day").notNull(),
  lastAskedAt: text("last_asked_at").notNull(),
}, (table) => [
  uniqueIndex("chat_unknown_questions_shop_language_text_unique").on(table.shopId, table.language, table.text),
  index("chat_unknown_questions_shop_first_day_idx").on(table.shopId, table.firstDay),
]);

/** The random key of each day's `visitorHash`, deleted together with that day's counts. */
export const requestLimitKeys = sqliteTable("request_limit_keys", {
  shopId: text("shop_id").notNull().references(() => shops.id),
  day: text("day").notNull(),
  key: text("key").notNull(),
}, (table) => [primaryKey({ columns: [table.shopId, table.day] })]);

/** How many times a page of the shop was opened on one day (#1252). Only these totals are kept, nothing about a visitor. See `src/domain/page-visits.ts`. */
export const pageVisitCounts = sqliteTable("page_visit_counts", {
  shopId: text("shop_id").notNull().references(() => shops.id),
  /** The shop's date. */
  day: text("day").notNull(),
  page: text("page", { enum: ["HOME", "RESERVE", "HOW_IT_WORKS", "REVIEWS", "WRITE_REVIEW", "ABOUT", "BECOME_A_PICKER"] }).notNull(),
  /** Where somebody came from. `INSIDE` is another page of the shop. */
  source: text("source", { enum: ["FACEBOOK", "INSTAGRAM", "WHATSAPP", "SMS", "GOOGLE", "OTHER_SITE", "UNKNOWN", "INSIDE"] }).notNull(),
  /** The berry in the link to the reservation; empty for none. No reference, so a berry can be deleted and its totals stay. */
  productId: text("product_id").notNull().default(""),
  visits: integer("visits").notNull(),
}, (table) => [primaryKey({ columns: [table.shopId, table.day, table.page, table.source, table.productId] })]);

/**
 * Where conversations come from (#1201). The website chat has one account per shop, made when its first message comes.
 * `FAKE` is the test channel and is refused in production. Messenger and WhatsApp add values to `channel` and `provider`,
 * so those two have no CHECK; keys stay in environment variables, never here.
 */
export const channelAccounts = sqliteTable(
  "channel_accounts",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    channel: text("channel", { enum: ["WEB_CHAT"] }).notNull(),
    provider: text("provider", { enum: ["OWN", "FAKE"] }).notNull(),
    externalId: text("external_id").notNull(),
    displayName: text("display_name").notNull(),
    status: text("status", { enum: ["CONNECTED", "PAUSED", "ERROR"] }).notNull().default("CONNECTED"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("channel_accounts_shop_channel_external_unique").on(table.shopId, table.channel, table.externalId),
    check("channel_accounts_valid_status", sql`${table.status} IN ('CONNECTED', 'PAUSED', 'ERROR')`),
  ],
);

/**
 * Somebody who writes to the shop on one channel. On the website `external_id` is the hash of the visitor's key, and the
 * number is not unique: two people, or one person on two devices, each have a contact of their own. `phone` and
 * `display_name` are as the visitor typed them; the customer's profile is never changed by them.
 */
export const channelContacts = sqliteTable(
  "channel_contacts",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    channelAccountId: text("channel_account_id").notNull().references(() => channelAccounts.id),
    externalId: text("external_id"),
    /** Saved as `normalizeMobile` saves it. */
    phone: text("phone"),
    displayName: text("display_name"),
    customerId: text("customer_id").references(() => customers.id),
    linkStatus: text("link_status", { enum: ["UNLINKED", "SUGGESTED", "LINKED"] }).notNull().default("UNLINKED"),
    /** Who decided `link_status` last: `system`, or the user who checked it. `system` means that nobody has checked it. */
    linkedBy: text("linked_by"),
    linkedAt: text("linked_at"),
    blockedAt: text("blocked_at"),
    blockedBy: text("blocked_by"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("channel_contacts_account_external_unique").on(table.channelAccountId, table.externalId).where(sql`${table.externalId} is not null`),
    index("channel_contacts_shop_phone_idx").on(table.shopId, table.phone),
    index("channel_contacts_shop_customer_idx").on(table.shopId, table.customerId),
    check("channel_contacts_valid_link_status", sql`${table.linkStatus} IN ('UNLINKED', 'SUGGESTED', 'LINKED')`),
  ],
);

/**
 * One lasting conversation per contact. Only the functions in `src/domain/inbox/conversations.ts` change it, one per event.
 * `waiting_since` is "Needs reply": the first customer message that nobody has answered.
 */
export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    contactId: text("contact_id").notNull().references(() => channelContacts.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["OPEN", "SNOOZED", "CLOSED"] }).notNull().default("OPEN"),
    assignedUserId: text("assigned_user_id").references(() => users.id, { onDelete: "set null" }),
    waitingSince: text("waiting_since"),
    /** When the customer started to wait for an answer (#1438). Unlike `waitingSince`, Later keeps it; an answer or Close ends it. */
    unansweredSince: text("unanswered_since"),
    snoozedUntil: text("snoozed_until"),
    /** When a later time last came back. It still counts as waiting until an answer comes after it, also after Undo. */
    remindedAt: text("reminded_at"),
    closedAt: text("closed_at"),
    closedBy: text("closed_by"),
    /** A reply window is counted from this, never stored. */
    lastInboundAt: text("last_inbound_at"),
    /** For sorting and the preview; the text is not copied. */
    lastMessageAt: text("last_message_at").notNull(),
    lastMessageId: text("last_message_id"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("conversations_contact_unique").on(table.contactId),
    index("conversations_shop_status_waiting_idx").on(table.shopId, table.status, table.waitingSince),
    index("conversations_shop_status_last_message_idx").on(table.shopId, table.status, table.lastMessageAt),
    check("conversations_valid_status", sql`${table.status} IN ('OPEN', 'SNOOZED', 'CLOSED')`),
  ],
);

/** What the customer and staff wrote, and staff's notes and calls. Each is deleted 24 months after it came (ADR-0025). */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    channelAccountId: text("channel_account_id").notNull().references(() => channelAccounts.id),
    direction: text("direction", { enum: ["IN", "OUT", "INTERNAL"] }).notNull(),
    type: text("type", { enum: ["TEXT", "IMAGE", "AUDIO", "VIDEO", "DOCUMENT", "STICKER", "LOCATION", "CONTACT", "NOTE", "CALL", "BOT_SUMMARY", "UNSUPPORTED"] }).notNull(),
    /** Untrusted text: never in logs, errors, audit entries or web addresses. */
    body: text("body"),
    metaJson: text("meta_json"),
    replyToMessageId: text("reply_to_message_id"),
    providerMessageId: text("provider_message_id"),
    /** From the client, so the same message sent twice is stored once. */
    idempotencyKey: text("idempotency_key"),
    sentVia: text("sent_via", { enum: ["INBOX", "PHONE_APP", "META_INBOX"] }),
    /** The user who wrote it; null for the customer and the phone app. */
    actor: text("actor"),
    status: text("status", { enum: ["RECEIVED", "SENDING", "SENT", "DELIVERED", "READ", "FAILED", "UNKNOWN"] }).notNull(),
    errorCode: text("error_code"),
    /** The provider's time, which gives the order. */
    sentAt: text("sent_at").notNull(),
    /** When it reached us. Unread and storage count from this. */
    createdAt: text("created_at").notNull(),
    editedAt: text("edited_at"),
    deletedAt: text("deleted_at"),
  },
  (table) => [
    uniqueIndex("messages_account_provider_unique").on(table.channelAccountId, table.providerMessageId).where(sql`${table.providerMessageId} is not null`),
    uniqueIndex("messages_shop_idempotency_unique").on(table.shopId, table.idempotencyKey).where(sql`${table.idempotencyKey} is not null`),
    index("messages_conversation_sent_idx").on(table.conversationId, table.sentAt, table.id),
    index("messages_conversation_created_idx").on(table.conversationId, table.createdAt, table.id),
    // The cleanup counts old messages each time the dashboard asks.
    index("messages_shop_created_idx").on(table.shopId, table.createdAt),
    check("messages_valid_direction", sql`${table.direction} IN ('IN', 'OUT', 'INTERNAL')`),
    check("messages_valid_type", sql`${table.type} IN ('TEXT', 'IMAGE', 'AUDIO', 'VIDEO', 'DOCUMENT', 'STICKER', 'LOCATION', 'CONTACT', 'NOTE', 'CALL', 'BOT_SUMMARY', 'UNSUPPORTED')`),
    check("messages_valid_sent_via", sql`${table.sentVia} IS NULL OR ${table.sentVia} IN ('INBOX', 'PHONE_APP', 'META_INBOX')`),
    check("messages_valid_status", sql`${table.status} IN ('RECEIVED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN')`),
  ],
);

/** An order shown beside a conversation. Deleting the order removes the link and keeps the conversation. */
export const conversationOrders = sqliteTable(
  "conversation_orders",
  {
    id: text("id").primaryKey(),
    shopId: text("shop_id").notNull().references(() => shops.id),
    conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    linkedBy: text("linked_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("conversation_orders_conversation_order_unique").on(table.conversationId, table.orderId),
    index("conversation_orders_shop_order_idx").on(table.shopId, table.orderId),
  ],
);

/**
 * "Somebody else" (#1207): this place in line and this conversation have the same number, but staff said that they are two
 * people, so nobody is asked again. A row goes with its place or its conversation.
 */
export const waitingListRefusedLinks = sqliteTable(
  "waiting_list_refused_links",
  {
    shopId: text("shop_id").notNull().references(() => shops.id),
    entryId: text("entry_id").notNull().references(() => waitingListEntries.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    refusedBy: text("refused_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.conversationId] }),
    index("waiting_list_refused_links_conversation_idx").on(table.conversationId),
  ],
);

/** How far one person has read one conversation, for their own "new". Not audited: it is not used to follow staff. */
export const conversationReads = sqliteTable(
  "conversation_reads",
  {
    shopId: text("shop_id").notNull().references(() => shops.id),
    conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    lastReadMessageId: text("last_read_message_id").notNull(),
    readAt: text("read_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.conversationId, table.userId] })],
);

/**
 * Who watches the chat on one day of the shop (#1202): one person, from the login. No row means nobody. The date is the
 * shop's, so the name is gone the next morning without a timer. Watching locks nothing.
 */
export const inboxWatch = sqliteTable(
  "inbox_watch",
  {
    shopId: text("shop_id").notNull().references(() => shops.id),
    date: text("date").notNull(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Since when this person watches; a take-over starts it again. */
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.shopId, table.date] })],
);
