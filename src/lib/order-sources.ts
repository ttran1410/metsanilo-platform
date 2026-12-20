/** The order sources each shop starts with. Screens also fall back to them when the shop's list can't be loaded (#604 B1). */
export const DEFAULT_ORDER_SOURCES = [
  { key: "WEBSITE", labelFi: "Verkkosivu", labelEn: "Website" },
  { key: "SMS", labelFi: "SMS", labelEn: "SMS" },
  { key: "WHATSAPP", labelFi: "WhatsApp", labelEn: "WhatsApp" },
  { key: "FACEBOOK", labelFi: "Facebook-viesti", labelEn: "Facebook message" },
  { key: "PHONE", labelFi: "Puhelin", labelEn: "Phone" },
  { key: "OTHER", labelFi: "Muu", labelEn: "Other" },
] as const;

/** The one source every shop always has: it cannot be deleted, is restored when missing, and Settings locks its key (#666, #677). */
export const CORE_ORDER_SOURCE_KEY = "WEBSITE";
