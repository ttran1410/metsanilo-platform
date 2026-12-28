"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, CreditCard, ExternalLink, Image as ImageIcon, Inbox, LockKeyhole, MapPin, Palette, Pause, Phone, Play, Plus, Save, ShieldAlert, Store, Trash2, type LucideIcon } from "lucide-react";
import { AdminConfirmDialog, AdminNotice, AdminPageHeader, AdminViewOnlyNotice } from "../presentation";
import { showAdminToast } from "../ui/admin-messages";
import { StorefrontThemeManager } from "./storefront-theme-manager";
import { ImageDropzone, StorefrontMediaManager, type MediaItem } from "./storefront-media";
import { SettingsSectionTabs } from "./settings-section-tabs";
import { parseSettingsUrlState, serializeSettingsUrlState } from "./url-state";
import { getAdminOrderSources } from "../shared/reference-data-cache";
import { CORE_ORDER_SOURCE_KEY } from "@/lib/order-sources";
import { loadSettingsData, type SettingsLoadErrorKey } from "./settings-loaders";
import { adminRequest } from "../shared/admin-response";
import { REFUND_WINDOW_DAYS } from "@/domain/refund-window";
import { permissionLabel } from "@/lib/permissions";

type Method = {
  id?: string;
  method: string;
  enabled: boolean;
  instructionsFi?: string | null;
  instructionsEn?: string | null;
  merchantDetailsJson?: string | null;
};

type ShopIdentity = {
  nameFi: string;
  nameEn: string;
  businessName: string;
  businessId: string;
  phone: string;
  email: string;
  hours: string;
  howItWorksVisible: boolean;
  aboutUsVisible: boolean;
  reviewsVisible: boolean;
  active: boolean;
  sameDayCutoffEnabled: boolean;
  sameDayCutoffTime: string;
  /** 0 is off (no limit); see REFUND_WINDOW_DAYS. */
  refundWindowDays: number;
  logoUrl?: string | null;
  faviconUrl?: string | null;
};

type Source = {
  id: string;
  key: string;
  labelFi: string;
  labelEn: string;
  active: boolean;
  sortOrder: number;
};

type Location = {
  id: string;
  type: "PICKUP" | "DELIVERY_ORIGIN";
  nameFi: string;
  nameEn: string;
  address: string;
  instructionsFi: string;
  instructionsEn: string;
  active: boolean;
  isDefault: boolean;
};

const PLACEHOLDER_SHOP: ShopIdentity = {
  nameFi: "",
  nameEn: "",
  businessName: "",
  businessId: "",
  phone: "",
  email: "",
  hours: "",
  howItWorksVisible: true,
  aboutUsVisible: true,
  reviewsVisible: true,
  active: true,
  sameDayCutoffEnabled: false,
  sameDayCutoffTime: "15:00",
  refundWindowDays: 0,
  logoUrl: null,
  faviconUrl: null,
};

// Each Settings section saves only its own shop fields.
type ShopField = Exclude<keyof ShopIdentity, "logoUrl" | "faviconUrl">;
const IDENTITY_FIELDS: ShopField[] = ["nameFi", "nameEn", "businessName", "businessId", "phone", "email", "hours"];
const VISIBILITY_FIELDS: ShopField[] = ["howItWorksVisible", "aboutUsVisible", "reviewsVisible"];
const CUTOFF_FIELDS: ShopField[] = ["sameDayCutoffEnabled", "sameDayCutoffTime"];
const INTAKE_FIELDS: ShopField[] = ["active"];
const REFUND_WINDOW_FIELDS: ShopField[] = ["refundWindowDays"];

type Section = "identity" | "fulfillment" | "payments" | "channels" | "storefront" | "themes" | "danger";

export function OperationsSettings({ canManageSettings, canReadFulfillment, canManageFulfillment, canReadSources, canManageSources, canReadMedia, canManageMedia, canManageTheme }: { canManageSettings: boolean; canReadFulfillment: boolean; canManageFulfillment: boolean; canReadSources: boolean; canManageSources: boolean; canReadMedia: boolean; canManageMedia: boolean; canManageTheme: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [activeSection, setActiveSection] = useState<Section>(() => parseSettingsUrlState(searchParams));
  useEffect(() => {
    const next = serializeSettingsUrlState(searchParams, activeSection);
    const applicationParams = new URLSearchParams(searchParams.toString());
    applicationParams.delete("_rsc");
    if (next.toString() !== applicationParams.toString()) router.replace(`?${next.toString()}`, { scroll: false });
  }, [activeSection, router, searchParams]);

  const [shopData, setShopData] = useState<ShopIdentity>(PLACEHOLDER_SHOP);
  const [savedShop, setSavedShop] = useState<ShopIdentity>(PLACEHOLDER_SHOP);

  const [methods, setMethods] = useState<Method[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loadErrors, setLoadErrors] = useState<Partial<Record<SettingsLoadErrorKey, string>>>({});

  // Page Media Assets
  const [logoMedia, setLogoMedia] = useState<MediaItem[]>([]);
  const [faviconMedia, setFaviconMedia] = useState<MediaItem[]>([]);

  const [shopLoaded, setShopLoaded] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [uploadingPageKey, setUploadingPageKey] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ title: string; description: string; confirmLabel?: string; destructive?: boolean; onConfirm: () => Promise<void> } | null>(null);

  const feedback = (text: string, nextTone: "success" | "error") => {
    setErrorMessage(nextTone === "error" ? text : "");
    if (nextTone === "success") showAdminToast(text);
  };

  function loadError(key: SettingsLoadErrorKey) {
    const error = loadErrors[key];
    return error ? (
      <AdminNotice tone="error" live>
        {error}{" "}
        <button type="button" className="btn btn-secondary text-xs" onClick={() => void loadAll()}>Retry</button>
      </AdminNotice>
    ) : null;
  }

  async function loadPageMedia(pageKey: "logo" | "favicon", setter: (items: MediaItem[]) => void) {
    if (!canReadMedia) return;
    await loadSettingsData(pageKey, () => adminRequest(`/api/admin/media?pageKey=${pageKey}`), setter, setLoadErrors);
  }

  async function loadAll() {
    await Promise.all([
      loadSettingsData("payments", () => adminRequest("/api/admin/payment-methods"), setMethods, setLoadErrors),
      loadSettingsData("identity", () => adminRequest("/api/admin/shop-settings"), (data) => {
        setShopData(data);
        setSavedShop(data);
        setShopLoaded(true);
      }, setLoadErrors),
      canReadSources && loadSettingsData("channels", async () => {
        const data = await getAdminOrderSources();
        if (!data) throw new Error("Order channels could not be loaded.");
        return data;
      }, setSources, setLoadErrors),
      canReadFulfillment && loadSettingsData("fulfillment", () => adminRequest("/api/admin/fulfillment-locations"), setLocations, setLoadErrors),
      loadPageMedia("logo", setLogoMedia),
      loadPageMedia("favicon", setFaviconMedia),
    ]);
  }

  useEffect(() => {
    // Load all settings once after the client workspace mounts.
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save Shop Identity & Contact
  // Sends only changed fields, with the values they were loaded with so the server can refuse a stale save.
  async function saveShopSettings(fields: ShopField[], nextShopData: ShopIdentity = shopData) {
    const changed = fields.filter((field) => nextShopData[field] !== savedShop[field]);
    if (changed.length === 0) {
      feedback("No changes to save.", "success");
      return;
    }
    const pick = (source: ShopIdentity) => Object.fromEntries(changed.map((field) => [field, source[field]]));
    try {
      const updated: ShopIdentity = await adminRequest("/api/admin/shop-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...pick(nextShopData), expected: pick(savedShop) }),
      });
      // Fields edited locally but not saved keep their edits; everything else shows the latest saved values.
      setShopData((current) => {
        const next = { ...updated };
        for (const field of Object.keys(current) as ShopField[]) {
          if (!changed.includes(field) && current[field] !== savedShop[field]) Object.assign(next, { [field]: current[field] });
        }
        return next;
      });
      setSavedShop(updated);
      feedback("Shop settings saved.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Could not save settings", "error");
    }
  }

  // Save Fulfillment Location
  async function saveLocation(event: FormEvent<HTMLFormElement>, location: Location) {
    event.preventDefault();
    try {
      const values = new FormData(event.currentTarget);
      const updated = await adminRequest(`/api/admin/fulfillment-locations/${location.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: values.get("type"),
          nameFi: values.get("nameFi"),
          nameEn: values.get("nameEn"),
          address: values.get("address"),
          instructionsFi: values.get("instructionsFi"),
          instructionsEn: values.get("instructionsEn"),
          active: values.get("active") === "on",
          isDefault: values.get("isDefault") === "on",
        }),
      });

      setLocations((rows) => rows.map((row) => (row.id === location.id ? updated : row)));
      feedback("Fulfillment location saved.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Location update failed", "error");
    }
  }

  async function addLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const values = new FormData(event.currentTarget);
      const data = await adminRequest("/api/admin/fulfillment-locations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: values.get("type"),
          nameFi: values.get("nameFi"),
          nameEn: values.get("nameEn"),
          address: values.get("address"),
          instructionsFi: values.get("instructionsFi") || "",
          instructionsEn: values.get("instructionsEn") || "",
          isDefault: values.get("isDefault") === "on",
        }),
      });
      setLocations((rows) => [...rows, data]);
      event.currentTarget.reset();
      feedback("Fulfillment location added.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Location could not be added", "error");
    }
  }

  async function deleteLocationItem(id: string) {
    setConfirmation({ title: "Delete fulfillment location?", description: "This can affect pickup and delivery operations. Review dependencies before continuing.", confirmLabel: "Delete location", destructive: true, onConfirm: async () => {
      try { await adminRequest(`/api/admin/fulfillment-locations/${id}`, { method: "DELETE" }); feedback("Fulfillment location deleted.", "success"); await loadAll(); }
      catch (error) { feedback(error instanceof Error ? error.message : "Could not delete location", "error"); }
    } });
  }

  // Save Payment Method
  async function savePaymentMethod(method: Method) {
    try {
      const updated = await adminRequest(`/api/admin/payment-methods/${method.method}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(method),
      });
      setMethods((rows) => rows.map((r) => (r.method === method.method ? updated : r)));
      feedback("Payment method settings updated.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Payment method update failed", "error");
    }
  }

  async function deletePaymentMethodItem(methodKey: string) {
    setConfirmation({ title: "Delete custom payment method?", description: `Remove '${methodKey}' from the shop configuration? Existing orders and audit history are preserved.`, confirmLabel: "Delete method", destructive: true, onConfirm: async () => {
      try { await adminRequest(`/api/admin/payment-methods/${methodKey}`, { method: "DELETE" }); feedback("Payment method deleted.", "success"); await loadAll(); }
      catch (error) { feedback(error instanceof Error ? error.message : "Could not delete payment method", "error"); }
    } });
  }

  // Save Order Source
  async function saveSource(event: FormEvent<HTMLFormElement>, source: Source) {
    event.preventDefault();
    try {
      const values = new FormData(event.currentTarget);
      const data = await adminRequest(`/api/admin/order-sources/${source.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: values.get("key"),
          labelFi: values.get("labelFi"),
          labelEn: values.get("labelEn"),
          sortOrder: Number(values.get("sortOrder")),
          active: values.get("active") === "on",
        }),
      });
      setSources((rows) => rows.map((row) => (row.id === source.id ? data : row)));
      feedback("Order intake channel saved.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Source update failed", "error");
    }
  }

  async function addSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const values = new FormData(event.currentTarget);
      const data = await adminRequest("/api/admin/order-sources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: values.get("key"),
          labelFi: values.get("labelFi"),
          labelEn: values.get("labelEn"),
          sortOrder: Number(values.get("sortOrder") || sources.length),
        }),
      });
      setSources((rows) => [...rows, data]);
      event.currentTarget.reset();
      feedback("Order intake channel added.", "success");
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Source could not be added", "error");
    }
  }

  async function deleteOrderSourceItem(id: string) {
    setConfirmation({ title: "Delete intake channel?", description: "New orders will no longer be able to use this channel. Existing orders are not changed.", confirmLabel: "Delete channel", destructive: true, onConfirm: async () => {
      try { await adminRequest(`/api/admin/order-sources/${id}`, { method: "DELETE" }); feedback("Order intake channel deleted.", "success"); await loadAll(); }
      catch (error) { feedback(error instanceof Error ? error.message : "Could not delete channel", "error"); }
    } });
  }

  // Upload Page Media Asset
  async function handleMediaUpload(pageKey: string, file: File, altFi: string, altEn: string) {
    setUploadingPageKey(pageKey);
    try {
      const formData = new FormData();
      formData.append("pageKey", pageKey);
      formData.append("file", file);
      formData.append("altFi", altFi || "Kuva");
      formData.append("altEn", altEn || "Image");

      await adminRequest("/api/admin/media", {
        method: "POST",
        body: formData,
      });

      feedback(`Media asset uploaded for ${pageKey}.`, "success");
      await loadAll();
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Upload failed", "error");
    } finally {
      setUploadingPageKey(null);
    }
  }

  async function deleteMediaAttachmentItem(attachmentId: string, pageKey: string) {
    try {
      await adminRequest(`/api/admin/media?attachmentId=${attachmentId}`, { method: "DELETE" });
      feedback(`Media asset deleted for ${pageKey}.`, "success");
      await loadAll();
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Could not delete media asset", "error");
    }
  }

  const sections: { id: Section; label: string; icon: LucideIcon; desc: string }[] = [
    { id: "identity", label: "Shop identity", icon: Building2, desc: "Branding, logo and contact details" },
    { id: "fulfillment", label: "Fulfillment hubs", icon: MapPin, desc: "Pickup locations and directions" },
    { id: "payments", label: "Payment methods", icon: CreditCard, desc: "Payment guidance and instructions" },
    { id: "channels", label: "Order channels", icon: Inbox, desc: "Intake sources and attribution" },
    { id: "storefront", label: "Storefront & media", icon: ImageIcon, desc: "Page visibility and managed imagery" },
    { id: "themes", label: "Frontstore themes", icon: Palette, desc: "Draft, preview and publish" },
    { id: "danger", label: "System & safety", icon: ShieldAlert, desc: "Emergency intake controls" },
  ];
  const canEditMedia = canReadMedia && canManageMedia;
  const mediaAccessNotice = !canReadMedia ? <AdminNotice tone="warning">You do not have permission to view storefront media.</AdminNotice> : !canManageMedia && <AdminViewOnlyNotice permission="media.write" />;
  const canEditShop = canManageSettings && shopLoaded;
  const shopDirty = canEditShop && [...IDENTITY_FIELDS, ...VISIBILITY_FIELDS].some((field) => shopData[field] !== savedShop[field]);

  return (
    <section className="admin-settings-workspace shell pb-20 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <AdminPageHeader
          eyebrow="Administration"
          title="Settings"
          description="Manage shop operations and customer-facing configuration by domain. Each section saves independently."
        />
        <Link
          href="/fi"
          target="_blank"
          className="btn btn-secondary text-xs font-bold flex items-center gap-1.5 shadow-2xs"
        >
           <span>View live storefront</span>
          <ExternalLink aria-hidden="true" />
        </Link>
      </div>

      {errorMessage && <AdminNotice tone="error" live>{errorMessage}</AdminNotice>}

      <SettingsSectionTabs>
        {sections.map((sec) => {
          const active = activeSection === sec.id;
          const Icon = sec.icon;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveSection(sec.id)}
              aria-current={active ? "page" : undefined}
              title={sec.desc}
              className={`settings-section-tab ${
                active
                  ? "bg-surface text-primary shadow-xs border border-line"
                  : "text-muted hover:text-ink hover:bg-surface/50"
              }`}
            >
              <Icon aria-hidden="true" />
              <span>{sec.label}</span>
            </button>
          );
        })}
      </SettingsSectionTabs>

      <main className="flex flex-col gap-6">
        {activeSection === "identity" && (
          <div className="flex flex-col gap-6">
            {loadError("identity")}
            {!canManageSettings && <AdminViewOnlyNotice permission="settings.operational" />}
            <form
              className="card p-5 grid gap-4 border border-line"
              onSubmit={(e) => { e.preventDefault(); void saveShopSettings(IDENTITY_FIELDS); }}
            >
              <div className="settings-section-heading">
                <span className="admin-section-icon" aria-hidden="true"><Building2 /></span>
                <div>
                <h3 className="font-bold text-lg text-ink">Shop identity and legal details</h3>
                <p className="text-xs muted">
                  Public brand names, legal identity and customer contact details.
                </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Finnish Shop Name (FI)</span>
                  <input
                    name="nameFi"
                    value={shopData.nameFi}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, nameFi: e.target.value })}
                    required
                  />
                </label>
                <label className="field">
                  <span className="font-semibold text-xs text-ink">English Shop Name (EN)</span>
                  <input
                    name="nameEn"
                    value={shopData.nameEn}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, nameEn: e.target.value })}
                    required
                  />
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Legal Business Name (Tmi / Oy)</span>
                  <input
                    name="businessName"
                    placeholder="Metsänilo Tmi"
                    value={shopData.businessName}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, businessName: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Y-Tunnus / Business ID</span>
                  <input
                    name="businessId"
                    placeholder="1234567-8"
                    value={shopData.businessId}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, businessId: e.target.value })}
                  />
                </label>
              </div>

              <hr className="my-1 border-line" />

              <div className="settings-subheading">
                <Phone aria-hidden="true" />
                <div><h4 className="font-bold text-sm text-ink">Customer contact</h4>
                <p className="text-xs muted">Shown on storefront, receipts, and order confirmation messages.</p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Customer Phone / SMS</span>
                  <input
                    name="phone"
                    type="tel"
                    value={shopData.phone}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, phone: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Support Email</span>
                  <input
                    name="email"
                    type="email"
                    value={shopData.email}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, email: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="font-semibold text-xs text-ink">Service Hours</span>
                  <input
                    name="hours"
                    value={shopData.hours}
                    disabled={!canEditShop}
                    onChange={(e) => setShopData({ ...shopData, hours: e.target.value })}
                  />
                </label>
              </div>

              {canEditShop && (
                <div className="mt-2">
                  <button type="submit" className="btn font-bold text-xs">
                    <Save aria-hidden="true" /> Save identity and contact
                  </button>
                </div>
              )}
            </form>

            <div className="flex flex-col gap-4">
              <div className="settings-section-heading">
                <span className="admin-section-icon" aria-hidden="true"><ImageIcon /></span>
                <div><h3 className="font-bold text-base text-ink">Brand assets</h3>
                <p className="text-xs muted">
                  Upload the storefront header mark and browser icon. The Metsänilo leaf remains the fallback.
                </p>
                </div>
              </div>

              {mediaAccessNotice}
              {loadError("logo")}
              {loadError("favicon")}

              <div className="grid gap-4 md:grid-cols-2">
                <ImageDropzone
                  label="Brand Header Logo"
                  description="Main logo displayed on storefront header lockup & receipts."
                  currentUrl={logoMedia[0]?.url || shopData.logoUrl}
                  defaultFallbackUrl="/metsanilo-leaf.svg"
                  onUpload={(file, altFi, altEn) => handleMediaUpload("logo", file, altFi, altEn)}
                  onRemove={logoMedia[0] ? () => deleteMediaAttachmentItem(logoMedia[0].attachmentId!, "logo") : undefined}
                  isUploading={uploadingPageKey === "logo"}
                  disabled={!canEditMedia}
                />

                <ImageDropzone
                  label="Browser Favicon Icon"
                  description="Favicon displayed in browser tabs & bookmarks."
                  currentUrl={faviconMedia[0]?.url || shopData.faviconUrl}
                  defaultFallbackUrl="/metsanilo-leaf.svg"
                  onUpload={(file, altFi, altEn) => handleMediaUpload("favicon", file, altFi, altEn)}
                  onRemove={faviconMedia[0] ? () => deleteMediaAttachmentItem(faviconMedia[0].attachmentId!, "favicon") : undefined}
                  isUploading={uploadingPageKey === "favicon"}
                  disabled={!canEditMedia}
                />
              </div>
            </div>
          </div>
        )}

        {activeSection === "fulfillment" && (
          <div className="card p-5 flex flex-col gap-4 border border-line">
            <div className="settings-section-heading">
              <span className="admin-section-icon" aria-hidden="true"><MapPin /></span>
              <div><h3 className="font-bold text-lg text-ink">Fulfilment locations</h3>
              <p className="text-xs muted">
                Manage customer pickup points and delivery dispatch origins.
              </p>
              </div>
            </div>

            {loadError("fulfillment")}
            {canReadFulfillment && !canManageFulfillment && <AdminViewOnlyNotice permission="settings.fulfillment.manage" />}
            {!canReadFulfillment && (
              <AdminNotice tone="warning">You do not have permission to view fulfilment locations.</AdminNotice>
            )}

            {canReadFulfillment && <div className="flex flex-col gap-4">
              {locations.map((loc) => (
                <form
                  key={loc.id}
                  className="grid gap-3 rounded-xl border border-line bg-surface-muted/30 p-4"
                  onSubmit={(e) => void saveLocation(e, loc)}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-xs text-ink">
                        {loc.type === "PICKUP" ? "Pickup location" : "Delivery dispatch origin"}
                      </span>
                      {loc.isDefault && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900 border border-amber-300">
                          Default for type
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(loc.address)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-primary hover:underline flex items-center gap-1"
                      >
                        Preview on Maps <ExternalLink aria-hidden="true" />
                      </a>

                      {!loc.isDefault && canManageFulfillment && (
                        <button
                          type="button"
                          className="btn btn-secondary text-xs text-danger py-1 px-2 font-bold"
                          onClick={() => void deleteLocationItem(loc.id)}
                        >
                          <Trash2 aria-hidden="true" /> Delete
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-2 md:grid-cols-3">
                    <select name="type" defaultValue={loc.type} disabled={!canManageFulfillment} className="text-xs">
                      <option value="PICKUP">Pickup Location</option>
                      <option value="DELIVERY_ORIGIN">Delivery Origin</option>
                    </select>
                    <input
                      name="nameFi"
                      defaultValue={loc.nameFi}
                      disabled={!canManageFulfillment}
                      placeholder="Finnish Name"
                      required
                      className="text-xs"
                    />
                    <input
                      name="nameEn"
                      defaultValue={loc.nameEn}
                      disabled={!canManageFulfillment}
                      placeholder="English Name"
                      required
                      className="text-xs"
                    />
                  </div>

                  <input
                    name="address"
                    defaultValue={loc.address}
                    disabled={!canManageFulfillment}
                    placeholder="Street Address & City"
                    required
                    className="text-xs"
                  />

                  <div className="grid gap-2 md:grid-cols-2">
                    <input
                      name="instructionsFi"
                      defaultValue={loc.instructionsFi}
                      disabled={!canManageFulfillment}
                      placeholder="Finnish Pickup Instructions (e.g. Aja K1-tasolle...)"
                      className="text-xs"
                    />
                    <input
                      name="instructionsEn"
                      defaultValue={loc.instructionsEn}
                      disabled={!canManageFulfillment}
                      placeholder="English Pickup Instructions (e.g. Drive to level K1...)"
                      className="text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-4 text-xs font-medium text-ink">
                      <label className="flex items-center gap-1.5">
                        <input name="active" type="checkbox" defaultChecked={loc.active} disabled={!canManageFulfillment} />
                        Active
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input name="isDefault" type="checkbox" defaultChecked={loc.isDefault} disabled={!canManageFulfillment} />
                        Set as Default for this Type
                      </label>
                    </div>
                    {canManageFulfillment && (
                      <button type="submit" className="btn text-xs font-bold">
                        Save Location
                      </button>
                    )}
                  </div>
                </form>
              ))}
            </div>}

            {canReadFulfillment && canManageFulfillment && (
              <form className="rounded-xl border border-dashed border-line p-4 flex flex-col gap-3 mt-2" onSubmit={(e) => void addLocation(e)}>
                <h4 className="font-bold text-xs text-ink uppercase tracking-wider"><Plus aria-hidden="true" /> Add fulfilment location</h4>
                <div className="grid gap-2 md:grid-cols-4">
                  <select name="type" className="text-xs">
                    <option value="PICKUP">Pickup Location</option>
                    <option value="DELIVERY_ORIGIN">Delivery Origin</option>
                  </select>
                  <input name="nameFi" placeholder="Finnish Name" required className="text-xs" />
                  <input name="nameEn" placeholder="English Name" required className="text-xs" />
                  <input name="address" placeholder="Address" required className="text-xs" />
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  <input name="instructionsFi" placeholder="Finnish Instructions" className="text-xs" />
                  <input name="instructionsEn" placeholder="English Instructions" className="text-xs" />
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <input name="isDefault" type="checkbox" /> Set Default
                  </label>
                  <button type="submit" className="btn text-xs font-bold">
                    Add Location
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* DOMAIN 3: PAYMENT METHODS */}
        {activeSection === "payments" && (
          <div className="card p-5 flex flex-col gap-4 border border-line">
            <div className="settings-section-heading">
              <span className="admin-section-icon" aria-hidden="true"><CreditCard /></span>
              <div>
              <h3 className="font-bold text-lg text-ink">Payment methods</h3>
              <p className="text-xs muted">
                Enable methods and maintain customer instructions. Changes are saved explicitly per method.
              </p>
              </div>
            </div>

            {loadError("payments")}
            {!canManageSettings && <AdminViewOnlyNotice permission="settings.operational" />}

            <div className="flex flex-col gap-4">
              {methods.map((method) => {
                const isSystemDefault = ["CASH", "BANK_TRANSFER", "MOBILEPAY"].includes(method.method);

                return (
                  <form key={method.method} className="settings-record-card" onSubmit={(event) => { event.preventDefault(); void savePaymentMethod(method); }}>
                    <div className="flex items-center justify-between border-b border-line pb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-ink">
                          {method.method === "MOBILEPAY"
                            ? "MobilePay"
                            : method.method === "CASH"
                            ? "Cash at pickup"
                            : method.method === "CARD"
                            ? "Card at pickup"
                            : method.method === "BANK_TRANSFER"
                            ? "Bank transfer"
                            : method.method}
                        </span>
                        {isSystemDefault ? (
                          <span className="admin-status-badge admin-status-neutral">
                            <LockKeyhole aria-hidden="true" /> System method
                          </span>
                        ) : (
                          <span className="admin-status-badge admin-status-success">
                            Custom method
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 font-bold text-xs">
                          <span>{method.enabled ? "Enabled" : "Disabled"}</span>
                          <input
                            type="checkbox"
                            checked={method.enabled}
                            disabled={!canManageSettings}
                            onChange={(event) => setMethods((rows) => rows.map((row) => row.method === method.method ? { ...row, enabled: event.target.checked } : row))}
                          />
                        </label>

                        {!isSystemDefault && canManageSettings && (
                          <button
                            type="button"
                            className="btn btn-secondary text-xs text-danger font-bold py-1 px-2"
                            onClick={() => void deletePaymentMethodItem(method.method)}
                          >
                            <Trash2 aria-hidden="true" /> Delete
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-2 md:grid-cols-2">
                      <label className="field">
                        <span className="font-semibold text-xs text-ink">Customer Instruction Note (FI)</span>
                        <input
                          value={method.instructionsFi ?? ""}
                          placeholder={
                            method.method === "MOBILEPAY"
                              ? "Maksu noudettaessa MobilePaylla numeroon 89123."
                              : "Ohje asiakkaalle..."
                          }
                          disabled={!canManageSettings}
                          onChange={(event) => setMethods((rows) => rows.map((row) => row.method === method.method ? { ...row, instructionsFi: event.target.value } : row))}
                        />
                      </label>
                      <label className="field">
                        <span className="font-semibold text-xs text-ink">Customer Instruction Note (EN)</span>
                        <input
                          value={method.instructionsEn ?? ""}
                          placeholder={
                            method.method === "MOBILEPAY"
                              ? "Pay via MobilePay to number 89123 at pickup."
                              : "Instructions for customer..."
                          }
                          disabled={!canManageSettings}
                          onChange={(event) => setMethods((rows) => rows.map((row) => row.method === method.method ? { ...row, instructionsEn: event.target.value } : row))}
                        />
                      </label>
                    </div>
                    {canManageSettings && <div className="settings-record-actions"><button type="submit" className="btn"><Save aria-hidden="true" />Save method</button></div>}
                  </form>
                );
              })}
            </div>

            {loadError("identity")}
            <div className="settings-record-card">
              <div>
                <h4 className="font-bold text-sm text-ink">Refund window</h4>
                <p className="text-xs muted">
                  How long after pickup or delivery a refund can be recorded normally. The window ends at 23:59 Helsinki time on the last day; the pickup or delivery day doesn&apos;t count. After it, only users with the {permissionLabel("orders.refund.override")} permission can record a late refund, with a reason.
                </p>
              </div>
              <label className="field">
                <span>Window length</span>
                <select value={shopData.refundWindowDays} disabled={!canEditShop} onChange={(e) => setShopData({ ...shopData, refundWindowDays: Number(e.target.value) })}>
                  {REFUND_WINDOW_DAYS.map((days) => <option key={days} value={days}>{days === 0 ? "Off (no limit)" : days === 1 ? "1 day" : `${days} days`}</option>)}
                </select>
              </label>
              {canEditShop && <div className="settings-record-actions"><button type="button" className="btn" onClick={() => void saveShopSettings(REFUND_WINDOW_FIELDS)}><Save aria-hidden="true" />Save refund window</button></div>}
            </div>
          </div>
        )}

        {activeSection === "channels" && (
          <div className="card p-5 flex flex-col gap-4 border border-line">
            <div className="settings-section-heading">
              <span className="admin-section-icon" aria-hidden="true"><Inbox /></span>
              <div><h3 className="font-bold text-lg text-ink">Order intake channels</h3>
              <p className="text-xs muted">
                Maintain attribution labels and ordering. Core channels are protected from deletion.
              </p>
              </div>
            </div>

            {loadError("channels")}
            {canReadSources && !canManageSources && <AdminViewOnlyNotice permission="settings.sources.manage" />}
            {!canReadSources && (
              <AdminNotice tone="warning">You do not have permission to view order channels.</AdminNotice>
            )}

            {canReadSources && <div className="flex flex-col gap-3">
              {sources.map((source) => {
                const isCoreChannel = source.key === CORE_ORDER_SOURCE_KEY;

                return (
                  <form
                    key={source.id}
                    className="grid gap-2 rounded-xl border border-line p-3 md:grid-cols-6 items-center bg-surface-muted/20"
                    onSubmit={(e) => void saveSource(e, source)}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <input name="key" defaultValue={source.key} disabled={!canManageSources || isCoreChannel} required className="text-xs font-mono font-bold" />
                      {isCoreChannel && (
                        <span title="System core channel" className="settings-lock-icon"><LockKeyhole aria-hidden="true" /></span>
                      )}
                    </div>

                    <input name="labelFi" defaultValue={source.labelFi} disabled={!canManageSources} required className="text-xs" />
                    <input name="labelEn" defaultValue={source.labelEn} disabled={!canManageSources} required className="text-xs" />
                    <input name="sortOrder" type="number" min="0" defaultValue={source.sortOrder} disabled={!canManageSources} className="text-xs" />

                    <label className="flex items-center gap-1.5 text-xs font-semibold">
                      <input name="active" type="checkbox" defaultChecked={source.active} disabled={!canManageSources} />
                      Active
                    </label>

                    <div className="flex items-center justify-end gap-2">
                      {canManageSources && (
                        <button type="submit" className="btn btn-secondary text-xs font-bold">
                          Save
                        </button>
                      )}
                      {!isCoreChannel && canManageSources && (
                        <button
                          type="button"
                          className="btn btn-secondary text-xs text-danger font-bold py-1 px-2"
                          onClick={() => void deleteOrderSourceItem(source.id)}
                        >
                          <Trash2 aria-hidden="true" /><span className="sr-only">Delete {source.labelEn}</span>
                        </button>
                      )}
                    </div>
                  </form>
                );
              })}
            </div>}

            {canReadSources && canManageSources && (
              <form className="rounded-xl border border-dashed border-line p-4 flex flex-col gap-3 mt-2" onSubmit={(e) => void addSource(e)}>
                <h4 className="font-bold text-xs text-ink uppercase tracking-wider"><Plus aria-hidden="true" /> Add custom order channel</h4>
                <div className="grid gap-2 md:grid-cols-4">
                  <input name="key" placeholder="KEY (e.g. INSTAGRAM)" required className="text-xs font-mono font-bold" />
                  <input name="labelFi" placeholder="Finnish Label" required className="text-xs" />
                  <input name="labelEn" placeholder="English Label" required className="text-xs" />
                  <button type="submit" className="btn text-xs font-bold">
                    Add Channel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {activeSection === "storefront" && (
          <div className="flex flex-col gap-6">
            {loadError("identity")}
            {!canManageSettings && <AdminViewOnlyNotice permission="settings.operational" />}
            <form
              className="card p-5 flex flex-col gap-4 border border-line"
              onSubmit={(e) => { e.preventDefault(); void saveShopSettings(VISIBILITY_FIELDS); }}
            >
              <div className="settings-section-heading">
                <span className="admin-section-icon" aria-hidden="true"><Store /></span>
                <div><h3 className="font-bold text-lg text-ink">Storefront page visibility</h3>
                <p className="text-xs muted">
                  Control active storefront pages. Disabling a page hides its link from navigation menus and returns 404 on direct access.
                </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {/* How it works toggle */}
                <div className="rounded-xl border border-line p-4 flex flex-col gap-2 bg-surface-muted/30">
                  <span className="font-bold text-xs text-ink">How it works</span>
                  <label className="flex items-center justify-between text-xs font-bold">
                    <span>{shopData.howItWorksVisible ? "Visible" : "Hidden · 404"}</span>
                    <input
                      type="checkbox"
                      checked={shopData.howItWorksVisible}
                      disabled={!canEditShop}
                      onChange={(e) => setShopData({ ...shopData, howItWorksVisible: e.target.checked })}
                    />
                  </label>
                </div>

                {/* Reviews toggle */}
                <div className="rounded-xl border border-line p-4 flex flex-col gap-2 bg-surface-muted/30">
                  <span className="font-bold text-xs text-ink">Reviews</span>
                  <label className="flex items-center justify-between text-xs font-bold">
                    <span>{shopData.reviewsVisible ? "Visible" : "Hidden · 404"}</span>
                    <input
                      type="checkbox"
                      checked={shopData.reviewsVisible}
                      disabled={!canEditShop}
                      onChange={(e) => setShopData({ ...shopData, reviewsVisible: e.target.checked })}
                    />
                  </label>
                </div>

                {/* About Us toggle */}
                <div className="rounded-xl border border-line p-4 flex flex-col gap-2 bg-surface-muted/30">
                  <span className="font-bold text-xs text-ink">About us</span>
                  <label className="flex items-center justify-between text-xs font-bold">
                    <span>{shopData.aboutUsVisible ? "Visible" : "Hidden · 404"}</span>
                    <input
                      type="checkbox"
                      checked={shopData.aboutUsVisible}
                      disabled={!canEditShop}
                      onChange={(e) => setShopData({ ...shopData, aboutUsVisible: e.target.checked })}
                    />
                  </label>
                </div>
              </div>

              {canEditShop && (
                <div>
                  <button type="submit" className="btn text-xs font-bold">
                    <Save aria-hidden="true" /> Save page visibility
                  </button>
                </div>
              )}
            </form>

            <StorefrontMediaManager canReadMedia={canReadMedia} canManageMedia={canManageMedia} />
          </div>
        )}

        {activeSection === "themes" && <StorefrontThemeManager canManageTheme={canManageTheme} />}

        {activeSection === "danger" && (
          <div className="card p-5 flex flex-col gap-4 border border-rose-200 bg-rose-50/20">
            <div className="settings-section-heading">
              <span className="admin-section-icon settings-section-icon-danger" aria-hidden="true"><ShieldAlert /></span>
              <div><h3 className="font-bold text-lg text-rose-900">System safety</h3>
              <p className="text-xs text-rose-800 font-medium">
                Emergency controls that immediately affect the public ordering path.
              </p>
              </div>
            </div>

            {loadError("identity")}
            {!canManageSettings && <AdminViewOnlyNotice permission="settings.operational" />}

            <div className="rounded-xl border border-rose-200 bg-surface p-4 flex flex-col gap-3">
              <div className="rounded-xl border border-line bg-surface-muted p-4 flex flex-col gap-3">
                <div>
                  <h4 className="font-bold text-sm text-ink">Same-day reservation cutoff</h4>
                  <p className="text-xs muted">Apply one local cutoff to pickup and home delivery. Future dates remain available.</p>
                </div>
                <label className="field-checkbox"><input type="checkbox" checked={shopData.sameDayCutoffEnabled} disabled={!canEditShop} onChange={(e) => setShopData({ ...shopData, sameDayCutoffEnabled: e.target.checked })} /><span>Enable same-day reservation cutoff</span></label>
                <label className="field"><span>Cutoff time (Europe/Helsinki)</span><input type="time" value={shopData.sameDayCutoffTime} disabled={!canEditShop || !shopData.sameDayCutoffEnabled} onChange={(e) => setShopData({ ...shopData, sameDayCutoffTime: e.target.value })} /></label>
                {canEditShop && <button type="button" className="btn btn-secondary self-start" onClick={() => void saveShopSettings(CUTOFF_FIELDS)}><Save aria-hidden="true" />Save cutoff setting</button>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-sm text-ink">Public reservation intake</h4>
                  <p className="text-xs muted">
                    Temporarily stop all public web reservations across all dates during harvest emergencies or storms.
                  </p>
                </div>
                {shopLoaded && (
                  <span className={`font-bold text-xs px-3 py-1 rounded-full border ${shopData.active ? "bg-emerald-100 text-emerald-900 border-emerald-300" : "bg-rose-100 text-rose-900 border-rose-300"}`}>
                    {shopData.active ? "Intake open" : "Intake paused"}
                  </span>
                )}
              </div>

              {canEditShop && (
                <div>
                  <button
                    type="button"
                    className={`btn text-xs font-bold ${shopData.active ? "btn-danger" : "btn-primary"}`}
                    onClick={() => {
                      const nextState = !shopData.active;
                      setConfirmation({ title: `${nextState ? "Resume" : "Pause"} public reservations?`, description: nextState ? "Customers will be able to submit new reservations again." : "Customers will no longer be able to submit new storefront reservations until intake is resumed.", confirmLabel: nextState ? "Resume reservations" : "Pause reservations", destructive: !nextState, onConfirm: () => saveShopSettings(INTAKE_FIELDS, { ...shopData, active: nextState }) });
                    }}
                  >
                    {shopData.active ? <><Pause aria-hidden="true" />Pause public reservations</> : <><Play aria-hidden="true" />Resume public reservations</>}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <AdminConfirmDialog
        open={confirmation !== null}
        title={confirmation?.title ?? "Confirm action"}
        description={confirmation?.description}
        confirmLabel={confirmation?.confirmLabel}
        destructive={confirmation?.destructive}
        onCancel={() => setConfirmation(null)}
        onConfirm={async () => { const action = confirmation?.onConfirm; setConfirmation(null); if (action) await action(); }}
      />

      {/* Floating Dirty-State Save Bar */}
      {shopDirty && (
        <div className="settings-savebar" role="status">
          <span><strong>Unsaved shop settings</strong><small>Save or discard identity and storefront visibility changes.</small></span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadAll()}
          >
            Discard changes
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void saveShopSettings([...IDENTITY_FIELDS, ...VISIBILITY_FIELDS])}
          >
            <Save aria-hidden="true" /> Save shop settings
          </button>
        </div>
      )}
    </section>
  );
}
