"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, CircleAlert, CircleEuro, Clock, HandCoins, Info, MessageCircle, MessagesSquare, Monitor, Shield, Star, Store, Truck } from "lucide-react";
import { permissionLabel, type Permission } from "@/lib/permissions";
import { AdminConfirmDialog } from "../presentation";
import { AdminRequestError, supportIdOf } from "../shared/admin-response";
import { LeaveDialog } from "../shared/leave-dialog";
import { useHeldBack } from "../shared/use-held-back";
import { useLeavingPage } from "../shared/use-leaving-page";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";
import { AdminHeaderActions, AdminHeaderBack, AdminHeading } from "../ui/admin-header-actions";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { ShopPhotos } from "../media/shop-photos";
import { AddPlaceDialog, AddSourceDialog } from "./settings-dialogs";
import { changesOf, countChanges, PARTS, rowKey, settingsProblem, takeIn, wrongFields, type Place, type SettingsPart, type SettingsState, type Source } from "./settings-model";
import { deleteRecord, loadPart, problemOf, recordsToSave, saveRecord, type RecordChanges, type SaveProblem } from "./settings-requests";
import { CustomerData } from "./customer-data";
import { CustomerLevels } from "./customer-levels";
import { PickerPrices } from "./picker-prices";
import { Limits, OrderSources, WebsiteChat, PaymentMethods, Places, ShopDetails, StorefrontPages, TakingOrdersSwitch, type SettingsForm } from "./settings-sections";
import { ShopLocation, type TimeZones } from "./shop-location";
import { parseSettingsSection, settingsUrl, type SettingsSection } from "./url-state";
import "./settings.css";

export type SettingsPermissions = { canManageSettings: boolean; canReadFulfillment: boolean; canManageFulfillment: boolean; canReadSources: boolean; canManageSources: boolean; canReadMedia: boolean; canManageMedia: boolean; canManageTheme: boolean; canReadCustomers: boolean; canReadPickers: boolean; canManagePickers: boolean; canReadProducts: boolean; canReadInbox: boolean };
type Conflict = Pick<RecordChanges, "part" | "key"> & { fields: string[] };
type Banner = { title: string; text: string; conflicts?: Conflict[]; supportId?: string };

const SECTIONS: Array<{ id: SettingsSection; label: string; about: string; Icon: typeof Store; /** A section without one is text only. */ part?: SettingsPart; permission?: Permission }> = [
  { id: "identity", label: "Shop details", about: "Name, contact, hours", Icon: Store, part: "shop", permission: "settings.operational" },
  { id: "fulfillment", label: "Pickup and delivery", about: "Places and directions", Icon: Truck, part: "places", permission: "settings.fulfillment.manage" },
  { id: "payments", label: "Payment methods", about: "MobilePay, cash, card", Icon: HandCoins, part: "methods", permission: "settings.operational" },
  { id: "pickerPrices", label: "Picker prices", about: "Usual prices and the two levels", Icon: CircleEuro, part: "prices", permission: "pickers.manage" },
  { id: "channels", label: "Order sources", about: "Phone, WhatsApp and more", Icon: MessageCircle, part: "sources", permission: "settings.sources.manage" },
  { id: "chat", label: "Website chat", about: "Ask us on every page", Icon: MessagesSquare, part: "shop", permission: "settings.operational" },
  { id: "limits", label: "Refunds and cutoff", about: "Time limits", Icon: Clock, part: "shop", permission: "settings.operational" },
  { id: "levels", label: "Customer levels", about: "Who is a VIP or regular", Icon: Star, part: "shop", permission: "settings.operational" },
  { id: "data", label: "Customer data", about: "How long it is kept", Icon: Shield },
  { id: "storefront", label: "Storefront", about: "Pages, photos, theme", Icon: Monitor, part: "shop", permission: "settings.operational" },
];
/** The parts that the pickers' permissions open, not those of settings. */
const pickers = (part: SettingsPart) => part === "prices" || part === "pickerLevels";
const FORM = "settings-form";
const SAVE = "settings-save";

export function SettingsWorkspace({ permissions, timeZones, towns }: { permissions: SettingsPermissions; timeZones: TimeZones; towns: string[] }) {
  const { canManageSettings, canReadFulfillment, canManageFulfillment, canReadSources, canManageSources, canReadMedia, canManageMedia, canManageTheme, canReadCustomers, canReadPickers, canManagePickers, canReadProducts, canReadInbox } = permissions;
  const router = useRouter();
  const phone = usePhone();
  const reads = useCallback((part: SettingsPart) => part === "places" ? canReadFulfillment : part === "sources" ? canReadSources : pickers(part) ? canReadPickers : true, [canReadFulfillment, canReadSources, canReadPickers]);
  const canEdit = (part: SettingsPart) => part === "places" ? canReadFulfillment && canManageFulfillment : part === "sources" ? canReadSources && canManageSources : pickers(part) ? canReadPickers && canManagePickers : canManageSettings;
  const sections = SECTIONS.filter(({ part }) => !part || reads(part));
  const asked = parseSettingsSection(new URLSearchParams(useSearchParams()));
  const section = sections.find(({ id }) => id === asked) ?? (phone ? null : sections[0]);

  const [state, setState] = useState<SettingsState>({ saved: {}, draft: {} });
  const [failed, setFailed] = useState<Partial<Record<SettingsPart, boolean>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  /** The last save had no usable answer, so the next one first asks what is there. */
  const unsure = useRef(false);
  const [adding, setAdding] = useState<"places" | "sources" | null>(null);
  const [deleting, setDeleting] = useState<{ part: "places" | "sources"; id: string; name: string } | null>(null);

  const changes = changesOf(state);
  const dirty = changes.length > 0;
  /** The person decided to leave, so the browser must not ask once more when the page before is a new load. */
  const [left, setLeft] = useState(false);
  const { leavingTo, stay: stayFromLink } = useLeavingPage(dirty && !left);
  const [leavingBack, setLeavingBack] = useState(false);
  const leaving = dirty && (leavingBack || leavingTo !== null);
  /** The sections before this one. Back goes through them first, and asks only when it would leave the page. */
  const [trail, setTrail] = useState<Array<SettingsSection | null>>([]);
  // Back changes the address before this page hears of it, so the address does not say what was open.
  const opened = useRef(asked);
  const leaveBack = useHeldBack(dirty || trail.length > 0, () => {
    if (trail.length > 0) { setTrail(trail.slice(0, -1)); show(trail[trail.length - 1]); return; }
    show(opened.current);
    setLeavingBack(true);
  }, "/admin");
  function stay() {
    stayFromLink();
    setLeavingBack(false);
  }
  function leave() {
    setLeft(true);
    stay();
    // The page added a history entry for Back, and `replace` takes it away.
    if (leavingTo !== null) router.replace(leavingTo); else leaveBack();
  }

  const load = useCallback((part: SettingsPart) => loadPart(part).then((rows) => {
    setState((old) => takeIn(old, part, rows));
    setFailed((old) => ({ ...old, [part]: false }));
  }, () => setFailed((old) => ({ ...old, [part]: true }))), []);
  useEffect(() => {
    for (const part of PARTS) if (reads(part)) void load(part);
  }, [reads, load]);

  function show(next: SettingsSection | null) {
    opened.current = next;
    window.history.replaceState(null, "", settingsUrl(next));
  }
  function go(next: SettingsSection | null) {
    if (window.location.pathname !== "/admin/settings") return;
    setTrail([...trail, opened.current]);
    show(next);
    window.scrollTo(0, 0);
  }

  // A refused save shows its first wrong field, which can be in another section, or else its message.
  const form = useRef<HTMLFormElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(false);
  const shown = section?.id;
  // A closing question gives the focus back to where it was, so this waits for that.
  const asking = leaving || deleting !== null;
  useEffect(() => {
    if (!wantsFocus.current || !banner || asking) return;
    const target = Object.keys(errors).length > 0 ? form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') : bannerRef.current;
    if (!target) return;
    wantsFocus.current = false;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  }, [asking, banner, errors, shown]);

  function refuse(next: Banner, wrong: Record<string, string> = {}, at?: SettingsSection) {
    wantsFocus.current = true;
    setErrors(wrong);
    setBanner(next);
    if (at && at !== section?.id) go(at);
  }

  /** True when nothing is left to save. */
  async function save(): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setSaving(true);
    try { return await saveChanges(); } finally { running.current = false; setSaving(false); }
  }

  async function saveChanges() {
    let now = state;
    const apply = (step: (old: SettingsState) => SettingsState) => { now = step(now); setState(step); };
    setBanner(null);
    setErrors({});
    if (unsure.current) {
      try {
        for (const part of new Set(changesOf(now).map((change) => change.part))) {
          const rows = await loadPart(part);
          apply((old) => takeIn(old, part, rows));
        }
        unsure.current = false;
      } catch (error) {
        void checkAdminConnection();
        refuse({ title: "It is not known if this was saved.", text: "The shop does not answer. Trying again is safe.", supportId: supportIdOf(error) });
        return false;
      }
    }
    const pending = changesOf(now);
    const labels = (ids: string[]) => pending.filter(({ id }) => ids.includes(id)).map(({ label }) => label).join(", ");
    const fix = (ids: string[]) => `Fix ${ids.length} ${ids.length === 1 ? "field" : "fields"}: ${labels(ids)}.`;
    const wrong = wrongFields(now, pending);
    if (Object.keys(wrong).length > 0) {
      refuse({ title: "Not saved.", text: fix(Object.keys(wrong)) }, wrong, pending.find(({ id }) => wrong[id])!.section);
      return false;
    }
    const rule = settingsProblem(now, pending);
    if (rule) { refuse({ title: "Not saved.", text: rule.text }, {}, rule.section); return false; }

    const saved: string[] = [];
    const problems: Array<{ record: RecordChanges; problem: SaveProblem }> = [];
    const supportIds: string[] = [];
    for (const record of recordsToSave(pending)) {
      try {
        const row = await saveRecord(record, now);
        apply((old) => takeIn(old, record.part, [row], { one: true, settled: { [record.key]: record.values } }));
        saved.push(...record.changes.map(({ label }) => label));
        // This tab got the old place from the page frame, so the frame is loaded again.
        if (record.part === "shop" && ["country", "usualCity", "timezone"].some((field) => field in record.values)) router.refresh();
      } catch (error) {
        const problem = problemOf(error, record, now);
        problems.push({ record, problem });
        const supportId = supportIdOf(error);
        if (supportId) supportIds.push(supportId);
        // The next request would have no answer either.
        if (problem.kind === "unknown") { unsure.current = true; void checkAdminConnection(); break; }
      }
    }
    // A new default place cleared the old one (#796).
    if (pending.some(({ part, field }) => part === "places" && (field === "isDefault" || field === "type"))) await load("places");

    if (problems.length === 0) {
      // A tick is named by its row: "Bank transfer saved", not "Bank transfer: in use saved".
      if (pending.length > 0) showAdminToast(pending.length === 1 ? `${saved[0].replace(/: in use$/, "")} saved` : `${countChanges(saved.length)} saved`);
      return true;
    }
    const fieldErrors = Object.assign({}, ...problems.map(({ problem }) => problem.kind === "fields" ? problem.errors : {})) as Record<string, string>;
    const conflicts = problems.flatMap(({ record: { part, key }, problem }) => problem.kind === "conflict" ? [{ part, key, fields: problem.fields }] : []);
    const texts = problems.map(({ problem }) => problem.kind === "fields" ? fix(Object.keys(problem.errors)) : problem.kind === "unknown" ? "It is not known if the rest was saved. Trying again is safe." : problem.text);
    refuse(
      { title: saved.length > 0 ? `Saved ${saved.length} of ${countChanges(pending.length)}.` : problems[0].problem.kind === "unknown" ? "It is not known if this was saved." : "Not saved.", text: saved.length === 0 && problems[0].problem.kind === "unknown" ? "The shop did not answer. Trying again is safe." : texts.join(" "), conflicts, supportId: supportIds.join(", ") },
      fieldErrors, problems[0].record.changes[0].section,
    );
    return false;
  }

  /** Shows what somebody else saved. Changes to other fields stay. */
  async function loadLatest(conflicts: Conflict[]) {
    try {
      for (const part of new Set(conflicts.map((conflict) => conflict.part))) {
        const rows = await loadPart(part);
        setState((old) => takeIn(old, part, rows, { settled: Object.fromEntries(conflicts.filter((conflict) => conflict.part === part).map(({ key, fields }) => {
          const typed = (old.draft[part] as typeof rows).find((row) => rowKey(part, row) === key) as Record<string, unknown> | undefined ?? {};
          return [key, fields.length > 0 ? Object.fromEntries(fields.map((field) => [field, typed[field]])) : typed];
        })) }));
      }
      setBanner(null);
      setErrors({});
      form.current?.focus();
      showAdminToast("The latest version is loaded");
    } catch (error) {
      void checkAdminConnection();
      refuse({ title: "The latest version did not load.", text: "Try again.", conflicts, supportId: supportIdOf(error) });
    }
  }

  function discard() {
    setState(({ saved }) => ({ saved, draft: saved }));
    setErrors({});
    setBanner(null);
    // The button that was pressed goes away.
    (document.getElementById(SAVE) ?? form.current)?.focus();
  }

  async function remove({ part, id, name }: NonNullable<typeof deleting>) {
    try {
      await deleteRecord(part, id);
      showAdminToast(`${name} deleted`);
    } catch (error) {
      refuse({ ...(error instanceof AdminRequestError && error.status < 500 ? { title: `${name} was not deleted.`, text: error.message } : { title: `It is not known if ${name} was deleted.`, text: "The list shows what is there now." }), supportId: supportIdOf(error) });
    }
    await load(part);
    setDeleting(null);
    if (document.activeElement === document.body) form.current?.focus();
  }

  const settingsForm: SettingsForm = {
    state, errors, phone, canEdit,
    setRows: (part, rows) => {
      setState((old) => ({ ...old, draft: { ...old.draft, [part]: rows } }));
      // A corrected field loses its message at once; the save checks again.
      if (Object.keys(errors).length > 0) {
        const next = { saved: state.saved, draft: { ...state.draft, [part]: rows } };
        const still = wrongFields(next, changesOf(next));
        setErrors((old) => Object.fromEntries(Object.entries(old).filter(([id]) => id in still)));
      }
    },
  };
  const closeAdd = () => setAdding(null);
  const added = (part: "places" | "sources", name: string) => { closeAdd(); showAdminToast(`${name} added`); void load(part); };
  const addUnknown = (part: "places" | "sources", error?: unknown) => { closeAdd(); refuse({ title: "It is not known if it was added.", text: "Check the list before you add it again.", supportId: supportIdOf(error) }); void checkAdminConnection(); void load(part); };
  const askDelete = (part: "places" | "sources", id: string, name: string) => setDeleting({ part, id, name });

  function content(id: SettingsSection): ReactNode {
    switch (id) {
      case "identity": return <ShopDetails form={settingsForm} location={<ShopLocation key="location" form={settingsForm} timeZones={timeZones} towns={towns} />} />;
      case "fulfillment": return <Places form={settingsForm} onAdd={() => setAdding("places")} onDelete={(place: Place) => askDelete("places", place.id, place.nameEn)} />;
      case "payments": return <PaymentMethods form={settingsForm} />;
      // Two parts: the prices, and what the levels mean.
      case "pickerPrices": return partContent("pickerLevels", () => <PickerPrices form={settingsForm} canReadProducts={canReadProducts} />);
      case "channels": return <OrderSources form={settingsForm} onAdd={() => setAdding("sources")} onDelete={(source: Source) => askDelete("sources", source.id, source.labelEn)} />;
      case "chat": return <WebsiteChat form={settingsForm} canReadInbox={canReadInbox} />;
      case "limits": return <Limits form={settingsForm} />;
      case "levels": return <CustomerLevels form={settingsForm} canReadCustomers={canReadCustomers} />;
      case "data": return <CustomerData />;
      case "storefront": return <StorefrontPages form={settingsForm} canReadMedia={canReadMedia} canManageTheme={canManageTheme} />;
    }
  }
  const partContent = (part: SettingsPart, ready: () => ReactNode) => state.draft[part] ? ready()
    : failed[part] ? <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="These settings did not load" text="Nothing was lost or changed. Check your connection and try again."><AdminButton kind="main" onClick={() => { setFailed((old) => ({ ...old, [part]: false })); void load(part); }}>Try again</AdminButton></AdminListState>
      : <div className="ui-settings-loading" role="status"><span className="sr-only">Loading settings</span><i /><i /><i /></div>;

  const follow = (id: SettingsSection) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (id !== section?.id) go(id);
  };
  const editsAnything = PARTS.some(canEdit);
  const discardButton = dirty && <AdminButton kind="quiet" disabled={saving} onClick={discard}>Discard</AdminButton>;

  return <>
    <AdminHeading>{phone && section ? section.label : "Settings"}</AdminHeading>
    {phone && section && <AdminHeaderBack><AdminIconButton kind="quiet" label="All settings" icon={<ChevronLeft aria-hidden="true" />} onClick={() => go(null)} /></AdminHeaderBack>}
    {!phone && editsAnything && <AdminHeaderActions><div className="ui-settings-save">
      <p role="status">{dirty ? `${countChanges(changes.length)} not saved` : "All changes saved"}</p>
      {discardButton}
      <AdminButton id={SAVE} type="submit" form={FORM} kind="main" saving={saving} aria-disabled={!dirty}>Save changes</AdminButton>
    </div></AdminHeaderActions>}
    <main className="ui-settings">
      {banner && <div ref={bannerRef} tabIndex={-1} className="ui-settings-banner"><AdminNote kind="blocking-error" supportId={banner.supportId} title={banner.title} text={banner.conflicts?.length ? `${banner.text} Load the latest version to see it. Your other changes stay.` : banner.text}
        action={banner.conflicts?.length ? <AdminButton size="small" onClick={() => void loadLatest(banner.conflicts!)}>Load the latest version</AdminButton> : undefined} /></div>}
      {(!phone || !section) && <nav className="ui-settings-nav" aria-label="Settings sections">
        {sections.map(({ id, label, about, Icon }) => <a key={id} href={settingsUrl(id)} aria-current={id === section?.id ? "true" : undefined} onClick={follow(id)}><Icon aria-hidden="true" /><span>{label}{phone && <small>{about}</small>}</span>{phone && <ChevronRight aria-hidden="true" />}</a>)}
      </nav>}
      <div className="ui-settings-body">
        <form ref={form} id={FORM} tabIndex={-1} noValidate aria-label={section?.label ?? "Settings"} onSubmit={(event) => { event.preventDefault(); if (dirty) void save(); }}>
          {section ? <div className="ui-settings-card">
            {section.part && section.permission && !canEdit(section.part) && <div className="ui-settings-view-only"><Info aria-hidden="true" /><p>You can read these settings. To change them you need the permission “{permissionLabel(section.permission)}”.</p></div>}
            {section.part ? partContent(section.part, () => content(section.id)) : content(section.id)}
          </div> : partContent("shop", () => <TakingOrdersSwitch form={settingsForm} />)}
          {phone && dirty && <div className="ui-settings-bar"><p role="status">{countChanges(changes.length)}</p>{discardButton}<AdminButton type="submit" kind="main" saving={saving}>Save</AdminButton></div>}
        </form>
        {/* Beside the form: its dialogs have a form of their own, and a browser reloads the page on the submit of a form in a form. */}
        {section?.id === "identity" && canReadMedia && state.draft.shop && <div className="ui-settings-card"><section aria-label="Shop logo"><header><h2>Shop logo</h2><p>Without a picture the shop shows the leaf.</p></header><ShopPhotos canEdit={canManageMedia} /></section></div>}
      </div>
    </main>
    {leaving && <LeaveDialog changes={changes} saving={saving} onStay={stay} onLeave={leave} onSave={() => void save().then((done) => { if (done) leave(); else stay(); })} />}
    {adding === "places" && <AddPlaceDialog onClose={closeAdd} onAdded={(place) => added("places", place.nameEn)} onUnknown={(error?: unknown) => addUnknown("places", error)} />}
    {adding === "sources" && <AddSourceDialog sortOrder={Math.max(-1, ...state.saved.sources!.map(({ sortOrder }) => sortOrder)) + 1} onClose={closeAdd} onAdded={(source) => added("sources", source.labelEn)} onUnknown={(error?: unknown) => addUnknown("sources", error)} />}
    {deleting && <AdminConfirmDialog open title={`Delete ${deleting.name}?`} description={deleting.part === "places" ? "Orders cannot use this place any more. A place that has orders cannot be deleted; turn it off instead." : "New orders cannot use this source any more. A source that has orders cannot be deleted; turn it off instead."} confirmLabel="Delete" destructive onCancel={() => setDeleting(null)} onConfirm={() => remove(deleting)} />}
  </>;
}
