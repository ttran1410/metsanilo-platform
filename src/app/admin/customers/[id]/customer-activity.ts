/** What an audit entry of a customer says, in words. Contacts, notes and hold reasons are never in an entry. */

type Values = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export const CUSTOMER_FIELD_NAMES: Record<string, string> = { contact: "contact details", name: "name", secondNames: "names under “Also orders”", notes: "note", streetAddress: "street address", postalCode: "postal code", city: "city", preferredFulfillmentMethod: "usual handover", preferredLanguage: "language", mobile: "phone", email: "email", facebookProfile: "Facebook profile", marketingConsent: "answer about offers" };
export const CHANNELS: Record<string, string> = { PHONE: "Phone", WHATSAPP: "WhatsApp", SMS: "Text message", EMAIL: "Email", FACEBOOK: "Facebook", WEBSITE: "Website", OTHER: "Another way", MIGRATION: "Moved from the old system" };
const names = (fields: string[]) => fields.map((field) => CUSTOMER_FIELD_NAMES[field] ?? field).join(", ").replace(/, ([^,]*)$/, " and $1");

export function describeCustomerActivity({ action, detailsJson }: { action: string; detailsJson: string }): { title: string; lines: string[] } {
  let details: Values = {};
  try { details = (JSON.parse(detailsJson) ?? {}) as Values; } catch { /* The title still says what happened. */ }
  const reason = text(details.reason) ? [`Reason: ${text(details.reason)}`] : [];
  switch (action) {
    case "customer.created": return { title: details.source === "ORDER_FORM" ? "Came with an order in the web shop" : details.source === "WEB_CHAT" ? "Wrote in the website chat" : "Added the customer", lines: [] };
    case "customer.profile_updated":
    case "customer.updated": { const fields = list(details.changedFields); return { title: fields.length ? `Changed the ${names(fields)}` : "Changed the profile", lines: [] }; }
    case "customer.marketing_consent_updated": return { title: details.to === "CONSENTED" ? "Agreed to offers" : "No longer agrees to offers", lines: [] };
    case "customer.contact_confirmed": return { title: "Confirmed the contact details", lines: text(details.channel) ? [CHANNELS[String(details.channel)] ?? String(details.channel)] : [] };
    case "customer.retention_hold_created": return { title: "Set a hold on the personal data", lines: [] };
    case "customer.retention_hold_released": return { title: "Released the hold on the personal data", lines: [] };
    case "customer.merged": { const filled = [...list(details.filledContactFields), ...(details.addedSecondNames ? ["secondNames"] : [])]; return { title: "Joined another profile into this one", lines: [...(filled.length ? [`Added: ${names(filled)}`] : []), ...reason] }; }
    case "customer.identity_kept_separate": return { title: "Kept two similar profiles", lines: reason };
    case "customer.anonymized": return { title: "Erased the personal data", lines: [] };
  }
  const words = action.replace(/^customer\./, "").replace(/[._]/g, " ");
  return { title: words[0].toUpperCase() + words.slice(1), lines: reason };
}
