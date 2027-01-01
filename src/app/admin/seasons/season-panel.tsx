"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarPlus, ChevronDown, CircleAlert, FileQuestion, Pause, Play, Plus } from "lucide-react";
import type { SaleGap } from "@/domain/harvest-sale-state";
import { formatStorefrontDate } from "@/lib/format";
import { colorStyle } from "../products/product-presentation";
import { productUrl } from "../products/url-state";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { adminRequest, AdminRequestError } from "../shared/admin-response";
import { useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminHelp, AdminProductName } from "../ui/admin-controls";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../ui/admin-row-action-menu";
import { AdminConfirmDialog } from "../ui/primitives";
import { AddBerriesDialog, CloseHarvestDialog, DuplicateSeasonDialog, HarvestDialog, HowSeasonsWorkDialog, LATEST_LOADED, PauseDialog, saveSeason, SeasonFormDialog, seasonFormValues, startCopy, StartSeasonDialog } from "./season-dialogs";
import { SellAgainDialog } from "./sell-again-dialog";
import {
  availabilityHref, canSellAgain, gapReasons, gapsAfterHarvestStart, harvestDates, harvestSaleText, hasEnded, litres, loadedOf, loadedQuery, nameProducts, nextYear, ordersHref, productName, SALE_DATES_WARNING, seasonBlockers, seasonDates, seasonMonths, sendSeasonCommand, stillApplies, targetProgress, toFormFailure,
  type SeasonAction, type SeasonAssignment, type SeasonDetail, type SeasonTotals, type SharedSeason,
} from "./season-model";
import { Figures, harvestMenu, HarvestSteps, harvestState, PauseNote, PeopleWaitingNote, SalePeriodMarks, SalePeriodsKey, seasonState, sellsOnSomeDays, startHarvestLabel, StateBadge } from "./season-parts";
import { SeasonSetupDialog } from "./season-setup";

export type SeasonAccess = { canManage: boolean; canPlanCapacity: boolean; canLinkOrders: boolean; moduleAccess: AdminModuleAccess };

/** The actions that only ask for a confirmation; starting and pausing have their own forms. */
type ClosingAction = Exclude<SeasonAction, "ACTIVE" | "PAUSED">;

/** An edit keeps the record it opened with, so a reload behind it cannot pair old values with a newer version. */
type OpenDialog =
  | { kind: "edit" | "start"; season: SharedSeason; harvests: SeasonAssignment[] } | { kind: "pause"; season: SharedSeason } | { kind: "duplicate" | "add" | "help" }
  | { kind: "close"; action: ClosingAction } | { kind: "harvest"; harvest: SeasonAssignment; /** Loaded with a later version of the harvest. */ season?: SharedSeason; action: "edit" | "pause" | "archive" | "remove" | "again" };

/** An open form on the latest version of its record, or null when it no longer applies (#1287). */
function onLatest(dialog: OpenDialog, { season, assignments }: SeasonDetail, today: string): OpenDialog | null {
  if (season.archivedAt) return null;
  if (dialog.kind === "edit") return { ...dialog, season, harvests: assignments };
  if (dialog.kind === "start") return season.status === "ACTIVE" ? null : { ...dialog, season, harvests: assignments };
  if (dialog.kind === "pause") return season.status === "ACTIVE" ? { ...dialog, season } : null;
  if (dialog.kind !== "harvest" || dialog.action === "archive" || dialog.action === "remove") return null;
  const harvest = assignments.find(({ id }) => id === dialog.harvest.id);
  return harvest && stillApplies(dialog.action, harvest, season, today) ? { ...dialog, harvest, season } : null;
}

const closeCopy = (enforced: boolean): Record<ClosingAction, { label: string; verb: string; text: string; past: string }> => ({
  COMPLETED: { label: "Complete season", verb: "Complete", past: "completed", text: `${enforced ? "Its berries take no new orders and no new litres." : "Customers can still order its days, because seasons do not control sales yet."} You can reopen it until you archive it.` },
  ARCHIVE: { label: "Archive season", verb: "Archive", past: "archived", text: "The season, its orders and its litres stay for history, and its days can no longer change. This cannot be undone." },
  DELETE: { label: "Delete season", verb: "Delete", past: "deleted", text: "This cannot be undone. To keep its history, complete and archive it instead." },
});

/** The closing steps that can work from the season's current state, now or after its berries are sorted out. */
function closingActions(season: SharedSeason, assignments: SeasonAssignment[]): ClosingAction[] {
  // Deleting needs a season without berries. One with sales never leaves it, and an archived season's berries are frozen.
  const canEmpty = season.archivedAt ? !assignments.length : !assignments.some((assignment) => assignment.usage?.hasSales);
  return [...(season.archivedAt ? [] : [season.status === "COMPLETED" ? "ARCHIVE" as const : "COMPLETED" as const]), ...(canEmpty ? ["DELETE" as const] : [])];
}

const berries = (count: number) => `${count} ${count === 1 ? "berry" : "berries"}`;

export function SeasonPanel({ seasonId, access, enforced, today, startsWithCopy, onChanged, onOpen }: { seasonId: string; access: SeasonAccess; enforced: boolean; today: string; /** Opens the form that copies it. */ startsWithCopy: boolean; /** The list shows the season's name and state too. */ onChanged: () => void; /** Another season, or none after deleting this one. */ onOpen: (id: string) => void }) {
  const detail = useAdminListData<SeasonDetail>(`/api/admin/seasons/${encodeURIComponent(seasonId)}`, "season-detail", "The season");
  if (detail.data) return <LoadedSeason detail={detail.data} access={access} enforced={enforced} today={today} startsWithCopy={startsWithCopy} reload={() => { detail.reload(); onChanged(); }} onOpen={onOpen} />;
  if (!detail.failure) return <section className="ui-season-panel"><div className="ui-season-loading" role="status"><span className="sr-only">Loading the season</span><i /><i /><i /></div></section>;
  const missing = detail.failure.code === "NOT_FOUND";
  return <section className="ui-season-panel"><AdminListState tone={missing ? undefined : "blocked"} icon={missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={missing ? "This season does not exist" : "The season did not load"} text={missing ? "It may have been deleted." : formatAdminQueryError(detail.failure, "The season did not load")}>
    {missing ? <AdminButton onClick={() => onOpen("")}>Other seasons</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}
  </AdminListState></section>;
}

function LoadedSeason({ detail: { season, totals, peopleWaiting, assignments }, access: { canManage, canPlanCapacity, moduleAccess }, enforced, today, startsWithCopy, reload, onOpen }: { detail: SeasonDetail; access: SeasonAccess; enforced: boolean; today: string; startsWithCopy: boolean; reload: () => void; onOpen: (id: string) => void }) {
  const phone = usePhone();
  const [dialog, setDialog] = useState<OpenDialog | null>(startsWithCopy && canManage ? { kind: "duplicate" } : null);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const [openHarvest, setOpenHarvest] = useState("");
  const [busy, setBusy] = useState(false);

  const { nameEn: name } = season;
  const path = `/${encodeURIComponent(season.id)}`;
  const memberPath = (assignment: SeasonAssignment) => `${path}/products/${encodeURIComponent(assignment.productId)}`;
  /** Closes only the dialog this render shows, so a harvest that finishes starting leaves a form opened meanwhile. */
  const close = () => setDialog((current) => current === dialog ? null : current);
  async function loadLatest() {
    const latest = await adminRequest<SeasonDetail>(`/api/admin/seasons${path}`).catch((error: unknown) => {
      if (error instanceof AdminRequestError && error.code === "NOT_FOUND") return null;
      throw error;
    });
    const next = dialog && latest && onLatest(dialog, latest, today);
    setDialog((current) => current === dialog ? next : current);
    if (next) showAdminToast(LATEST_LOADED);
    setFailure(null);
    reload();
  }
  const succeed = (text: string) => { setFailure(null); close(); showAdminToast(text); reload(); };

  /** A refused command says why and reloads, because the reason is usually newer than the page. */
  async function run(command: () => Promise<unknown>, done: () => void) {
    if (busy) return;
    setBusy(true);
    try { await command(); } catch (error) {
      const refused = toFormFailure(error, "this season");
      setFailure({ title: "Nothing was saved.", text: refused.stale ? `${refused.changed} The latest version is shown now.` : refused.message });
      close();
      reload();
      return;
    } finally { setBusy(false); }
    done();
  }
  /** For commands that touch several berries: a refusal names the ones it is about. */
  async function sendNamed<T>(commandPath: string, method: "POST" | "PATCH", body: object, harvests = assignments) {
    try { return await sendSeasonCommand<T>(commandPath, method, body); } catch (error) { throw nameProducts(error, harvests); }
  }

  const editable = canManage && !season.archivedAt;
  const start = startCopy(season);
  const ended = hasEnded(season, today);
  const openStart = () => setDialog({ kind: "start", season, harvests: assignments });
  const startHarvest = (assignment: SeasonAssignment) => {
    const left = gapsAfterHarvestStart(assignment.sale);
    return run(
      () => sendSeasonCommand(memberPath(assignment), "PATCH", { action: "update", status: "ACTIVE", assignmentId: assignment.id, ...loadedOf(assignment) }),
      () => succeed(`${productName(assignment)} ${assignment.status === "PAUSED" ? "resumed" : "started"}${left.length > 0 ? `. It cannot be ordered yet: ${gapReasons(left)}.` : ""}`),
    );
  };

  /* The season's own buttons: one next step, two others, and the rest under More. */
  const copy = closeCopy(enforced);
  const [first, ...others] = closingActions(season, assignments).map((action): ActionMenuItem => ({ id: action, label: copy[action].label, danger: action !== "COMPLETED", onClick: () => setDialog({ kind: "close", action }) }));
  const edit: ActionMenuItem = { id: "edit", label: "Edit dates", onClick: () => setDialog({ kind: "edit", season, harvests: assignments }) };
  const add: ActionMenuItem = { id: "add", label: "Add a berry", icon: <Plus aria-hidden="true" />, onClick: () => setDialog({ kind: "add" }) };
  const pause: ActionMenuItem = { id: "pause", label: "Pause", icon: <Pause aria-hidden="true" />, onClick: () => setDialog({ kind: "pause", season }) };
  const begin: ActionMenuItem = { id: "start", label: `${start.verb} season`, icon: season.status === "PAUSED" ? <Play aria-hidden="true" /> : undefined, onClick: openStart };
  const duplicate: ActionMenuItem = { id: "duplicate", label: season.status === "COMPLETED" ? "Copy to next year" : "Duplicate season", onClick: () => setDialog({ kind: "duplicate" }) };
  const active = season.status === "ACTIVE";
  const completed = season.status === "COMPLETED";
  // A completed season takes no more berries until it is reopened.
  const canAdd = editable && !completed;
  const closing = first ? [first, ...others] : [];
  const buttons: { main?: ActionMenuItem; second: ActionMenuItem[]; more: ActionMenuItem[] } = !canManage ? { second: [], more: [] }
    : season.archivedAt ? { second: [duplicate], more: closing }
      : ended ? { main: first, second: [edit, add], more: [active ? pause : begin, duplicate, ...others] }
        : completed ? { main: duplicate, second: [edit], more: [begin, ...closing] }
          : active ? { second: [pause, add], more: [edit, duplicate, ...closing] }
            // An empty season has its next step in the middle of the page.
            : { main: assignments.length ? begin : undefined, second: assignments.length ? [edit, add] : [edit], more: [...(assignments.length ? [] : [begin]), duplicate, ...closing] };
  if (phone) { buttons.more = [...buttons.second.filter((item) => item !== add), ...buttons.more.filter((item) => item !== add)]; buttons.second = []; }
  const button = (item: ActionMenuItem, kind: "main" | "second") => <AdminButton key={item.id} kind={kind} icon={item.icon} onClick={item.onClick}>{item.label}</AdminButton>;

  /** Opens the form that sells a harvest that sold and ran out again (#1248), for staff who may change both its days and its litres. */
  const sellAgain = (assignment: SeasonAssignment) => canManage && canPlanCapacity && enforced && canSellAgain(assignment, season, today) ? () => setDialog({ kind: "harvest", harvest: assignment, action: "again" }) : null;
  function stepAction(assignment: SeasonAssignment, step: SaleGap): ReactNode {
    const again = sellAgain(assignment);
    // A computer has the button in the berry's row already.
    if ((step === "NO_CAPACITY" || step === "NO_OPEN_DAY") && again) return phone && <AdminButton size="small" onClick={again}>Sell again</AdminButton>;
    if (step === "NO_CAPACITY" || step === "NO_OPEN_DAY") return canPlanCapacity && <AdminButtonLink size="small" href={availabilityHref(assignment, today, true)}>Plan litres</AdminButtonLink>;
    if (!editable) return null;
    if (step === "STAFF_ONLY") return <AdminButtonLink size="small" href={productUrl(assignment.productId, "visibility")}>Change</AdminButtonLink>;
    if (step === "SEASON_NOT_STARTED" || step === "SEASON_PAUSED") return <AdminButton size="small" onClick={openStart}>{start.verb} season</AdminButton>;
    if (assignment.status !== "COMPLETED" && (step === "HARVEST_NOT_STARTED" || step === "HARVEST_PAUSED")) return <AdminButton size="small" onClick={() => void startHarvest(assignment)}>{startHarvestLabel(assignment)}</AdminButton>;
    return null;
  }
  const menuOf = (assignment: SeasonAssignment) => {
    if (!canManage) return [];
    const open = (action: "edit" | "pause" | "archive" | "remove") => () => setDialog({ kind: "harvest", harvest: assignment, action });
    const items = harvestMenu(assignment, { editable, removeLabel: "Remove from season", on: { edit: open("edit"), pause: open("pause"), archive: open("archive"), remove: open("remove"), start: () => void startHarvest(assignment) } });
    // A phone's card is a button itself, so selling again is the first choice of its menu.
    const again = phone && sellAgain(assignment);
    return again ? [{ id: "again", label: "Sell again", onClick: again }, ...items] : items;
  };

  // A dialog to complete a season that someone completed meanwhile opens nothing.
  const closeAction = dialog?.kind === "close" && !(dialog.action === "COMPLETED" && (season.archivedAt || completed)) ? dialog.action : null;
  const blockers = closeAction ? seasonBlockers(closeAction, assignments) : [];
  const harvest = dialog?.kind === "harvest" ? dialog.harvest : null;
  const harvestName = harvest ? `the ${productName(harvest).toLowerCase()} harvest` : "";

  return <section className="ui-season-panel" aria-labelledby="season-name">
    <header>
      <div><h2 id="season-name" tabIndex={-1}>{name}</h2><StateBadge state={seasonState(season, today)} />{!phone && season.nameFi !== name && <span lang="fi">{season.nameFi}</span>}{phone && <p>{seasonDates(season)}</p>}</div>
      {canManage && <div role="group" aria-label="Season actions">
        {buttons.second.map((item) => button(item, "second"))}
        {!phone && buttons.main && button(buttons.main, "main")}
        {buttons.more.length > 0 && <AdminRowActionMenu compact="header" label={`More actions for ${name}`} items={buttons.more} />}
      </div>}
    </header>
    {failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />}
    <PauseNote title="Nobody can order from this season." record={season} />
    {ended && <AdminNote kind="blocking-warning" title="This season has ended." text={`Its last day was ${formatStorefrontDate(season.endDate, "en")}. Complete it when its orders are finished.`} />}
    {season.notes && <p className="ui-season-quiet">{season.notes}</p>}
    {editable && completed && <AdminNote kind="information" id="season-completed" text="This season is completed. To plan the next one, copy it: the berries and their days come along, one year later." />}

    {assignments.length === 0
      ? <div className="ui-season-card"><AdminListState icon={<CalendarPlus aria-hidden="true" />} title={canAdd ? "Which berries are in this season?" : "No berries in this season"} text={canAdd ? "Add each berry with its harvest days. You can change them later." : "Nobody has added a berry yet."}>{canAdd && <AdminButton kind="main" icon={add.icon} onClick={add.onClick}>Add berries</AdminButton>}</AdminListState></div>
      : <Timeline season={season} assignments={assignments} phone={phone} open={openHarvest} onOpen={setOpenHarvest} menuOf={menuOf} sellAgain={phone ? () => null : sellAgain} details={(assignment) => <HarvestDetails assignment={assignment} season={season} today={today} moduleAccess={moduleAccess} stepAction={(step) => stepAction(assignment, step)} />} />}
    {phone && canAdd && assignments.length > 0 && <AdminButton size="large" icon={add.icon} onClick={add.onClick}>Add a berry</AdminButton>}
    {assignments.length > 0 && <SeasonProgress totals={totals} />}
    <AdminNote kind="information" id={`seasons-${enforced ? "enforced" : "not-enforced"}`} text={enforced ? "Pausing or completing a season stops new orders on its days." : "Pausing a season stops new orders on its days. Completing it does not."} action={<AdminButton kind="quiet" size="small" onClick={() => setDialog({ kind: "help" })}>How seasons work</AdminButton>} />
    {phone && buttons.main && <div className="ui-season-bar">{button(buttons.main, "main")}</div>}

    {dialog?.kind === "help" && <HowSeasonsWorkDialog enforced={enforced} onClose={close} />}
    {dialog?.kind === "edit" && <SeasonFormDialog title={`Edit ${name}`} harvests={dialog.harvests} harvestNote={enforced ? undefined : SALE_DATES_WARNING} initial={seasonFormValues(dialog.season)} submitLabel="Save season" onClose={close} onLoadLatest={loadLatest} onSave={async (values, moves) => {
      await saveSeason(dialog.season, dialog.harvests, values, moves);
      succeed(`${values.nameEn} saved${moves.length > 0 ? `, with new days for ${berries(moves.length)}` : ""}`);
    }} />}
    {dialog?.kind === "duplicate" && enforced && <SeasonSetupDialog source={season} startsWith="copy" canPlanLitres={canPlanCapacity} today={today} onClose={close} onDone={(id, message) => {
      close();
      if (message) showAdminToast(message);
      onOpen(id);
    }} />}
    {dialog?.kind === "duplicate" && !enforced && <DuplicateSeasonDialog name={name} completed={completed} initial={{ ...seasonFormValues(season), startDate: nextYear(season.startDate), endDate: nextYear(season.endDate) }} onClose={close} onSave={async (values) => {
      const made = await sendNamed<{ season: SharedSeason }>("", "POST", { action: "clone", sourceSeasonId: season.id, ...values });
      succeed(`${values.nameEn} created`);
      onOpen(made.season.id);
    }} />}
    {dialog?.kind === "add" && <AddBerriesDialog season={season} enforced={enforced} canPlanLitres={canPlanCapacity && enforced} today={today} onClose={close} onSeasonSaved={reload} onAdded={(names) => succeed(names.length === 1 ? `${names[0]} added` : `${berries(names.length)} added`)} />}
    {dialog?.kind === "start" && <StartSeasonDialog season={dialog.season} harvests={dialog.harvests} enforced={enforced} canPlanCapacity={canPlanCapacity} today={today} onClose={close} onLoadLatest={loadLatest} onSave={async (harvests, notReady) => {
      await sendNamed(path, "PATCH", { action: "status", status: "ACTIVE", ...loadedOf(dialog.season), ...(harvests.length > 0 && { harvests }) }, dialog.harvests);
      succeed(`${name} ${startCopy(dialog.season).past}${notReady.length > 0 ? `. Cannot be ordered yet: ${notReady.join(", ")}.` : ""}`);
    }} />}
    {dialog?.kind === "pause" && <PauseDialog title={`Pause ${name}?`} submitLabel="Pause season" onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await sendSeasonCommand(path, "PATCH", { action: "status", status: "PAUSED", reason, ...loadedOf(dialog.season) });
      succeed(`${name} paused`);
    }}>{assignments.some((assignment) => !assignment.archivedAt) && <p className="ui-field-hint">Every berry in it pauses too. A berry you paused on its own stays paused when you resume the season.</p>}</PauseDialog>}
    {closeAction && <AdminConfirmDialog open title={blockers.length > 0 ? `${name} cannot be ${copy[closeAction].past} yet` : `${copy[closeAction].verb} ${name}?`} description={blockers.length > 0 ? `Sort out ${blockers.length === 1 ? "this berry" : "these berries"} first.` : copy[closeAction].text} confirmLabel={copy[closeAction].label} cancelLabel={blockers.length > 0 ? "Close" : "Not now"} destructive={closeAction !== "COMPLETED"} blocked={blockers.length > 0} onCancel={close} onConfirm={() => {
      const loaded = loadedOf(season);
      if (closeAction === "DELETE") return run(() => sendSeasonCommand(`${path}?${loadedQuery(season)}`, "DELETE"), () => { showAdminToast(`${name} deleted`); onOpen(""); });
      return run(() => sendSeasonCommand(path, "PATCH", closeAction === "ARCHIVE" ? { action: "archive", ...loaded } : { action: "status", status: closeAction, ...loaded }), () => succeed(`${name} ${copy[closeAction].past}`));
    }}>
      {blockers.length > 0 && <ul className="ui-season-blockers">{blockers.map(({ assignment, reason }) => <li key={assignment.id}><AdminProductName color={assignment.product?.color ?? null}>{productName(assignment)}: {reason}</AdminProductName></li>)}</ul>}
      {closeAction === "COMPLETED" && blockers.length === 0 && <PeopleWaitingNote count={peopleWaiting} />}
    </AdminConfirmDialog>}
    {harvest && dialog?.kind === "harvest" && dialog.action === "edit" && <HarvestDialog title={`Edit ${harvestName}`} berry={productName(harvest)} season={dialog.season ?? season} harvest={harvest} others={harvest.otherHarvests ?? []} enforced={enforced} onClose={close} onLoadLatest={loadLatest} onSeasonSaved={reload} onSave={async (payload) => {
      await sendSeasonCommand(memberPath(harvest), "PATCH", { action: "update", assignmentId: harvest.id, ...payload });
      succeed(`${productName(harvest)} saved`);
    }} />}
    {harvest && dialog?.kind === "harvest" && dialog.action === "again" && <SellAgainDialog berry={productName(harvest)} harvest={harvest} season={dialog.season ?? season} others={harvest.otherHarvests ?? []} today={today} onClose={close} onLoadLatest={loadLatest} onSave={async (payload) => {
      await sendSeasonCommand(memberPath(harvest), "PATCH", { action: "sell_again", assignmentId: harvest.id, ...payload });
      succeed(`${productName(harvest)} is on sale again, ${harvestDates({ startDate: payload.dates[0], endDate: payload.dates.at(-1)! })}`);
    }} />}
    {harvest && dialog?.kind === "harvest" && dialog.action === "pause" && <PauseDialog title={`Pause ${harvestName}?`} submitLabel="Pause harvest" onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await sendSeasonCommand(memberPath(harvest), "PATCH", { action: "update", status: "PAUSED", reason, assignmentId: harvest.id, ...loadedOf(harvest) });
      succeed(`${productName(harvest)} paused`);
    }} />}
    {harvest && dialog?.kind === "harvest" && (dialog.action === "archive" || dialog.action === "remove") && <CloseHarvestDialog action={dialog.action} harvest={harvest} name={harvestName} enforced={enforced} onCancel={close}
      removal={{ title: `Remove ${productName(harvest).toLowerCase()} from ${name}?`, text: "Its harvest days, target, note and unused litres here are deleted for good. The product itself stays.", label: "Remove from season" }}
      onConfirm={() => dialog.action === "archive"
        ? run(() => sendSeasonCommand(memberPath(harvest), "PATCH", { action: "archive", assignmentId: harvest.id, ...loadedOf(harvest) }), () => succeed(`${productName(harvest)} archived`))
        : run(() => sendSeasonCommand(`${memberPath(harvest)}?assignmentId=${encodeURIComponent(harvest.id)}&${loadedQuery(harvest)}`, "DELETE"), () => succeed(`${productName(harvest)} removed`))} />}
  </section>;
}

/** One row per berry, with its harvest as a bar over the season's months. A phone shows each berry as a card. */
function Timeline({ season, assignments, phone, open, onOpen, menuOf, sellAgain, details }: { season: SharedSeason; assignments: SeasonAssignment[]; phone: boolean; open: string; onOpen: (id: string) => void; menuOf: (assignment: SeasonAssignment) => ActionMenuItem[]; /** Its button beside the menu, or null. */ sellAgain: (assignment: SeasonAssignment) => (() => void) | null; details: (assignment: SeasonAssignment) => ReactNode }) {
  const id = useId();
  const { months, place } = seasonMonths(season);
  const short = phone || months.length > 5;
  const monthName = (date: string, index: number) => formatStorefrontDate(date, "en", { month: short ? "short" : "long", ...(!phone && index > 0 && date.slice(5, 7) === "01" && { year: "numeric" }) });
  const heads = <div className="ui-season-months" aria-hidden="true">{months.map((month, index) => <span key={month}>{months.length > 12 && index % 3 > 0 ? "" : monthName(month, index)}</span>)}</div>;
  const offersAgain = assignments.some((assignment) => sellAgain(assignment));
  return <div className="ui-season-timeline" data-again={offersAgain || undefined} style={{ "--ui-months": months.length } as React.CSSProperties}>
    {!phone && heads}
    <ul aria-label="Berries in this season">{assignments.map((assignment) => {
      const { left, width } = place(assignment);
      const name = productName(assignment);
      const target = assignment.targetVolumeMl === null ? "No target" : `${litres(assignment.targetVolumeMl)} target`;
      const sale = harvestSaleText(assignment, harvestDates);
      const again = sellAgain(assignment);
      const color = assignment.product?.color ?? null;
      const expanded = open === assignment.id;
      const toggle = { type: "button" as const, "aria-expanded": expanded, "aria-controls": `${id}-${assignment.id}`, onClick: () => onOpen(expanded ? "" : assignment.id) };
      const badge = <StateBadge state={harvestState(assignment.sale)} />;
      const menu = menuOf(assignment);
      return <li key={assignment.id} style={colorStyle(color)}>
        {phone ? <button {...toggle} className="ui-season-berry-card">
          <span><strong><AdminProductName color={color}>{name}</AdminProductName></strong><span>{assignment.targetVolumeMl === null ? "No target" : litres(assignment.targetVolumeMl)}</span></span>
          <span><span>{sale.dates}{sale.onSale && <><br />{sale.onSale}</>}</span>{badge}</span>
          <span className="ui-season-track" aria-hidden="true"><i data-periods={sellsOnSomeDays(assignment) || undefined} style={{ left: `${left}%`, width: `${width}%` }}><SalePeriodMarks harvest={assignment} /></i></span>
        </button> : <>
          <div className="ui-season-berry"><strong><AdminProductName color={color}>{name}</AdminProductName></strong>{badge}</div>
          <div className="ui-season-lane"><button {...toggle} className="ui-season-bar-button" data-periods={assignment.salePeriods.length > 0 || undefined} style={{ left: `min(${left}%, 100% - 128px)`, width: `${width}%` }} aria-label={`${name}, ${sale.onSale ? `${sale.dates}, ${sale.onSale}` : sale.dates}, ${target}`}>
            <SalePeriodMarks harvest={assignment} /><span><strong>{sale.dates}</strong>{sale.onSale ?? target}</span><ChevronDown aria-hidden="true" />
          </button></div>
        </>}
        {(menu.length > 0 || again) && <div className="ui-season-menu">{again && <AdminButton size="small" onClick={again}>Sell again</AdminButton>}{menu.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${name}`} items={menu} />}</div>}
        <div id={`${id}-${assignment.id}`} className="ui-season-details" hidden={!expanded}>{expanded && details(assignment)}</div>
      </li>;
    })}</ul>
    {phone && heads}
    {assignments.some(sellsOnSomeDays) && <SalePeriodsKey />}
  </div>;
}

function HarvestDetails({ assignment, season, today, moduleAccess, stepAction }: { assignment: SeasonAssignment; season: SharedSeason; today: string; moduleAccess: AdminModuleAccess; stepAction: (step: SaleGap) => ReactNode }) {
  const name = productName(assignment);
  const { orderMetrics } = assignment;
  const links = [
    { label: "See its days", href: availabilityHref(assignment, today) },
    { label: "See its orders", href: ordersHref(assignment, season.id) },
    { label: "Open the product", href: `/admin/products/${encodeURIComponent(assignment.productId)}` },
  ].filter(({ href }) => canOpenAdminHref(href, moduleAccess));
  return <>
    <HarvestSteps name={name} sale={assignment.sale} action={stepAction} />
    <PauseNote title={`Only ${name.toLowerCase()} is paused.`} record={assignment} />
    <Figures label={`${name} figures`} rows={[
      ["Planned", litres(assignment.plannedVolumeMl ?? 0)],
      ["Last planned day", assignment.lastPlannedDate ? harvestDates({ startDate: assignment.lastPlannedDate, endDate: assignment.lastPlannedDate }) : "None"],
      ["Reserved", litres(assignment.reservedVolumeMl ?? 0)],
      ...(orderMetrics ? [["Ordered", litres(orderMetrics.orderedVolumeMl)], ["Handed over", litres(orderMetrics.fulfilledVolumeMl)]] as Array<[string, string]> : []),
      ...(orderMetrics && assignment.targetVolumeMl !== null ? [["Of the target", targetProgress(orderMetrics.fulfilledVolumeMl, assignment.targetVolumeMl)]] as Array<[string, string]> : []),
    ]} />
    {assignment.notes && <p>{assignment.notes}</p>}
    {links.length > 0 && <p className="ui-season-links">{links.map(({ label, href }) => <Link key={label} href={href} aria-label={`${label}: ${name}`}>{label}</Link>)}</p>}
  </>;
}

/** Reserved is planned litres held for open and finished orders; ordered and handed over follow the season orders count towards. */
function SeasonProgress({ totals: { orderMetrics, harvestCount, targetCount, targetVolumeMl, reservedVolumeMl } }: { totals: SeasonTotals }) {
  const compared = orderMetrics !== null && targetCount > 0;
  return <section className="ui-season-card ui-season-progress" aria-labelledby="season-progress">
    <h3 id="season-progress">So far <AdminHelp about="these figures" text={orderMetrics ? "Reserved is held from the planned litres. Ordered counts this season's orders, without cancelled, rejected and missed ones." : "Reserved is held from the planned litres for orders."} /></h3>
    <Figures label="Season figures" rows={[
      ["Reserved", litres(reservedVolumeMl)],
      ...(orderMetrics ? [["Orders", String(orderMetrics.orderCount)], ["Ordered", litres(orderMetrics.orderedVolumeMl)], ["Handed over", litres(orderMetrics.fulfilledVolumeMl)]] as Array<[string, string]> : []),
      ...(compared ? [["Of the target", targetProgress(orderMetrics.fulfilledTowardsTargetMl, targetVolumeMl)]] as Array<[string, string]> : []),
    ]} />
    {compared && targetCount < harvestCount && <p className="ui-season-quiet">The target counts only the {berries(targetCount)} that {targetCount === 1 ? "has" : "have"} one, of {harvestCount}.</p>}
  </section>;
}
