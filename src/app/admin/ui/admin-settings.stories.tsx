import type { Meta, StoryObj } from "@storybook/react";
import type { Method, Place, ShopSettings, Source } from "../settings/settings-model";
import { SettingsWorkspace } from "../settings/settings-workspace";
import { adminFont } from "./admin-font";
import { AdminHeadingSlot } from "./admin-header-actions";
import { AdminToastRegion } from "./admin-messages";
import "./admin-menu.css";

const updatedAt = "2026-12-01T10:00:00.000Z";
const shop: ShopSettings = { nameFi: "Metsänilo", nameEn: "Metsänilo", businessName: "", businessId: "", phone: "+358 40 999 0000", email: "shop@example.com", hours: "9–17", country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki", howItWorksVisible: true, aboutUsVisible: true, reviewsVisible: false, pickersVisible: false, waitingListVisible: false, orderPageVisible: false, visitCountingEnabled: false, chatEnabled: true, chatStaffEnabled: false, chatOrdersEnabled: false, chatPromiseFi: "Vastaamme yleensä saman päivän aikana.", chatPromiseEn: "We usually answer the same day.", answerHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" }, active: true, sameDayCutoffEnabled: true, sameDayCutoffTime: "15:00", refundWindowDays: 7, customerLevels: { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50_000, regularMinOrders: 3 } };
const methods: Method[] = (["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"] as const).map((method) => ({ method, enabled: method !== "OTHER", instructionsFi: method === "MOBILEPAY" ? "Maksa noudettaessa numeroon 12345." : "", instructionsEn: method === "MOBILEPAY" ? "Pay to number 12345 at pickup." : "", updatedAt }));
const places: Place[] = [
  { id: "market", type: "PICKUP", nameFi: "Porin tori", nameEn: "Pori market square", address: "Kauppatori 1, Pori", instructionsFi: "Punainen teltta", instructionsEn: "The red tent", active: true, isDefault: true, updatedAt },
  { id: "station", type: "PICKUP", nameFi: "Asema", nameEn: "Railway station", address: "Asematie 2, Pori", instructionsFi: "", instructionsEn: "", active: false, isDefault: false, updatedAt },
  { id: "farm", type: "DELIVERY_ORIGIN", nameFi: "Tila", nameEn: "Farm", address: "Metsätie 5, Ulvila", instructionsFi: "", instructionsEn: "", active: true, isDefault: true, updatedAt },
];
const sources: Source[] = [["WEBSITE", "Verkkosivu", "Website"], ["SMS", "SMS", "SMS"], ["WHATSAPP", "WhatsApp", "WhatsApp"], ["FACEBOOK", "Facebook-viesti", "Facebook message"], ["PHONE", "Puhelin", "Phone"], ["OTHER", "Muu", "Other"]].map(([key, labelFi, labelEn], sortOrder) => ({ id: key, key, labelFi, labelEn, active: true, sortOrder, updatedAt }));

// Example prices only: every price starts empty in a real shop (#1188).
const pickerPrices = [["blue", "Blueberry", "blue", 250, 200], ["lingon", "Lingonberry", "red", 200, 160], ["rasp", "Raspberry", "pink", 400, null]].map(([productId, nameEn, color, cleanCents, needsCleaningCents]) => ({ productId, nameFi: nameEn, nameEn, color, cleanCents, needsCleaningCents, version: 1, updatedAt }));
const pickerLevels = { cleanFi: "Kypsiä ja ehjiä, ei juuri lehtiä.", cleanEn: "Ripe and whole, almost no leaves.", needsCleaningFi: "Hyviä marjoja, mukana lehtiä tai raakoja marjoja.", needsCleaningEn: "Good berries, with some leaves or unripe ones." };

/** Answers the page's requests, because Storybook has no server. */
function answer({ conflict = false, fails = false, waits = false } = {}) {
  return () => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const { pathname } = new URL(String(input), window.location.origin);
      if (!pathname.startsWith("/api/admin/")) return original(input, init);
      if (waits) return new Promise(() => {});
      if (fails) return Response.json({ code: "INTERNAL_ERROR", message: "Failed" }, { status: 500 });
      if (init?.method && conflict) return Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields: ["hours", "phone"], updatedBy: "Maija Mäkinen", updatedAt } }, { status: 409 });
      if (init?.method) return Response.json({ data: { ...shop, ...JSON.parse(String(init.body)) } });
      return Response.json({ data: pathname.endsWith("shop-settings") ? shop : pathname.endsWith("level-counts") ? { vip: 14, regular: 31, others: 167 } : pathname.endsWith("payment-methods") ? methods : pathname.endsWith("fulfillment-locations") ? places : pathname.endsWith("order-sources") ? sources : pathname.endsWith("picker-prices") ? pickerPrices : pathname.endsWith("picker-prices/levels") ? pickerLevels : [] });
    };
    return () => { window.fetch = original; };
  };
}
const section = (name?: string) => ({ nextjs: { appDirectory: true, navigation: { pathname: "/admin/settings", query: name ? { section: name } : {} } } });
const everything = { canManageSettings: true, canReadFulfillment: true, canManageFulfillment: true, canReadSources: true, canManageSources: true, canReadMedia: true, canManageMedia: true, canManageTheme: true, canReadCustomers: true, canReadPickers: true, canManagePickers: true, canReadProducts: true, canReadInbox: true };

const meta = {
  title: "Admin / Settings", component: SettingsWorkspace,
  parameters: { layout: "fullscreen", ...section() },
  args: { permissions: everything, timeZones: { FI: ["Europe/Helsinki"], SE: ["Europe/Stockholm"], PT: ["Europe/Lisbon", "Atlantic/Azores", "Atlantic/Madeira"] }, towns: ["Pomarkku", "Pori", "Porvoo", "Rauma", "Ulvila", "Äänekoski", "Noormarkku"] },
  beforeEach: answer(),
  decorators: [(Story) => <><div className={`admin-app ${adminFont.variable}`}><header className="ui-shell-header" style={{ margin: 0 }}><div className="ui-header-row"><span id="ui-header-back" className="ui-header-back-step" /><h1 className="ui-header-title"><AdminHeadingSlot /></h1><div id="ui-header-actions" className="ui-header-actions" /></div></header><div className="ui-shell-content" style={{ margin: 0 }}><Story /></div></div><AdminToastRegion className={adminFont.variable} /></>],
} satisfies Meta<typeof SettingsWorkspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ShopDetails: Story = {};
/** On a phone the default story is the list of sections, and this one the section. */
export const ShopDetailsSection: Story = { parameters: section("identity") };
export const PickupAndDelivery: Story = { parameters: section("fulfillment") };
export const PaymentMethods: Story = { parameters: section("payments") };
export const PickerPrices: Story = { parameters: section("pickerPrices") };
export const OrderSources: Story = { parameters: section("channels") };
export const WebsiteChat: Story = { parameters: section("chat") };
export const RefundsAndCutoff: Story = { parameters: section("limits") };
export const CustomerLevels: Story = { parameters: section("levels") };
export const CustomerData: Story = { parameters: section("data") };
export const Storefront: Story = { parameters: section("storefront") };
/** Change the hours and save. */
export const Conflict: Story = { beforeEach: answer({ conflict: true }) };
export const ViewOnly: Story = { args: { permissions: { ...everything, canManageSettings: false, canManageFulfillment: false, canManageSources: false, canManageMedia: false, canManageTheme: false, canManagePickers: false } } };
export const Loading: Story = { beforeEach: answer({ waits: true }) };
export const DidNotLoad: Story = { beforeEach: answer({ fails: true }) };
