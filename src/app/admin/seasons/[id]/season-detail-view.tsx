"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminConfirmDialog, AdminEmptyState, AdminLoadingState, AdminNotice, AdminPageHeader, AdminRecordCard, AdminStatusBadge } from "../../presentation";
import { canOpenAdminHref, type AdminModuleAccess } from "../../shared/admin-links";
import { loadAdminQuery } from "../../shared/admin-query-result";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { AddProductsDialog } from "../add-products-dialog";
import { HarvestCloseDialogs, HarvestSaleBadge, HarvestSaleSteps, harvestToggle, pauseHarvestCopy, PauseReason, toAssignmentValues, toggleIsStep } from "../harvest-controls";
import { AssignmentFormDialog, ErrorActionNotice, PauseDialog, SeasonFormDialog, toFormFailure } from "../season-forms";
import {
  asStaleSeasonForm, availabilityHref, formatRange, hasEnded, litres, nameProducts, nextYear, ordersHref, productName, SALE_DATES_WARNING, SEASON_STATUS_LABELS, seasonBadge, seasonBlockers, bilingualName, sendSeasonCommand, stillMissing, targetProgress,
  type SeasonAction, type SeasonAssignment, type SeasonDetail, type SeasonStatus, type SeasonTotals, type SharedSeason,
} from "../season-model";
import { formatStorefrontDate } from "@/lib/format";
import { SeasonsNotEnforcedNotice } from "../seasons-workspace";
import { StartSeasonDialog } from "../start-season-dialog";

/** The actions that only ask for a confirmation; starting and pausing have their own forms. */
type ClosingAction = Exclude<SeasonAction, "ACTIVE" | "PAUSED">;

/** An edit keeps the record it opened with, so a reload behind it cannot pair old values with a newer version. */
type OpenDialog =
  | { kind: "edit"; season: SharedSeason; harvests: SeasonAssignment[] } | { kind: "duplicate" } | { kind: "add" }
  | { kind: "season"; action: ClosingAction } | { kind: "pause"; season: SharedSeason } | { kind: "start"; season: SharedSeason; harvests: SeasonAssignment[] }
  | { kind: "harvest"; harvest: SeasonAssignment; action: "edit" | "pause" | "archive" | "remove" };

const ACTION_COPY: Record<Exclude<SeasonAction, "ACTIVE">, { label: string; title: string; description: string; done: string }> = {
  PAUSED: { label: "Pause season", title: "Pause this season?", description: "Every product in the season is paused with it. Each product keeps its own status for when you resume. Existing orders can still be fulfilled.", done: "Season paused." },
  COMPLETED: { label: "Complete season", title: "Complete this season?", description: "You can reopen the season until you archive it.", done: "Season completed." },
  ARCHIVE: { label: "Archive season", title: "Archive this season?", description: "Archiving keeps the season, its orders and its capacity for history, and locks its harvest dates. It cannot be undone. Delete is only for a season that was never used.", done: "Season archived." },
  DELETE: { label: "Delete season", title: "Delete this season?", description: "Deleting removes the season permanently and only works while it has no products. To keep its history, complete and archive it instead.", done: "Season deleted." },
};

/** Starting a season has three names, by where it starts from; the button, the dialog and the message all use the same one (#827). */
function startCopy({ status }: SharedSeason) {
  const [verb, done] = status === "PAUSED" ? ["Resume", "resumed"] : status === "COMPLETED" ? ["Reopen", "reopened"] : ["Activate", "activated"];
  return { label: `${verb} season`, title: `${verb} this season?`, description: "Products whose own harvest is already active start with the season.", done: `Season ${done}.` };
}

/** The closing steps that can work from the season's current state, now or after its products are sorted out. */
function closingActions(season: SharedSeason, assignments: SeasonAssignment[]): ClosingAction[] {
  // Deleting needs a season without products. One with sales never leaves it, and an archived season's products are frozen.
  const canEmpty = season.archivedAt ? !assignments.length : !assignments.some((assignment) => assignment.usage?.hasSales);
  return [...(season.archivedAt ? [] : [season.status === "COMPLETED" ? "ARCHIVE" as const : "COMPLETED" as const]), ...(canEmpty ? ["DELETE" as const] : [])];
}

function salesEffect(action: SeasonAction, enforced: boolean) {
  if (action !== "PAUSED" && action !== "COMPLETED") return "";
  if (action === "PAUSED") return " Nobody can place a new order until you resume it, not even staff by phone.";
  if (!enforced) return " Customers can still order, because completing a season does not control sales yet.";
  return " Its products take no new orders or capacity plans.";
}

/** At most two buttons; the rest is in a menu with the destructive ones last (#827). */
function Actions({ name, direct, more }: { name: string; direct: ActionMenuItem[]; more: ActionMenuItem[] }) {
  const [buttons, menu] = direct.length ? [direct, more] : [more, []];
  if (!buttons.length) return null;
  return <div className="flex flex-wrap gap-2" role="group" aria-label={`${name} actions`}>
    {buttons.map((item) => <button key={item.id} type="button" className="btn btn-secondary" disabled={item.disabled} onClick={item.onClick}>{item.label}</button>)}
    {menu.length > 0 && <AdminRowActionMenu label={`More actions: ${name}`} items={menu} />}
  </div>;
}

function Figures({ label, rows }: { label: string; rows: Array<[string, string]> }) {
  return <dl className="flex flex-wrap gap-4 text-sm" aria-label={label}>{rows.map(([term, value]) => <div key={term}><dt className="muted">{term}</dt><dd className="ops-tabular font-bold">{value}</dd></div>)}</dl>;
}

/** Reserved is capacity held for open and fulfilled orders; ordered and fulfilled follow the season orders count towards. */
function SeasonProgress({ totals }: { totals: SeasonTotals }) {
  const { orderMetrics, harvestCount, targetCount } = totals;
  const coverage = targetCount === 0 ? "No harvest has a target yet." : `${targetCount} of ${harvestCount} ${harvestCount === 1 ? "harvest has" : "harvests have"} a target.`;
  return <section className="grid gap-2" aria-labelledby="season-progress">
    <div><h2 id="season-progress" className="text-xl font-bold">Harvest progress</h2></div>
    <Figures label="Season totals" rows={[
      ["Reserved", litres(totals.reservedVolumeMl)],
      ...(orderMetrics ? [["Orders", String(orderMetrics.orderCount)], ["Ordered", litres(orderMetrics.orderedVolumeMl)], ["Fulfilled", litres(orderMetrics.fulfilledVolumeMl)]] as Array<[string, string]> : []),
      ...(orderMetrics && targetCount > 0 ? [["Progress", targetProgress(orderMetrics.fulfilledTowardsTargetMl, totals.targetVolumeMl)]] as Array<[string, string]> : []),
    ]} />
    <p className="muted text-sm">{coverage}{orderMetrics && targetCount > 0 ? " Progress compares only those harvests." : ""}</p>
    <p className="muted text-sm"><strong>Reserved</strong> is planned capacity held by orders placed in this season.{orderMetrics && <> <strong>Ordered</strong> adds up the orders that count towards this season in reports, without cancelled, rejected and missed ones.</>}</p>
  </section>;
}

function SeasonActionImpact({ action, season, assignments }: { action: SeasonAction; season: SharedSeason; assignments: SeasonAssignment[] }) {
  const blockers = seasonBlockers(action, assignments);
  if (blockers.length) return <div className="mt-4"><AdminNotice tone="warning"><strong>Not possible yet. Sort out {blockers.length === 1 ? "this product" : "these products"} first:</strong><ul className="mt-2 list-disc pl-5">{blockers.map(({ assignment, reason }) => <li key={assignment.id}>{productName(assignment)}: {reason}</li>)}</ul></AdminNotice></div>;
  const open = assignments.filter((assignment) => !assignment.archivedAt);
  if (action === "DELETE" || !open.length) return null;
  return <div className="mt-4"><p className="font-bold">Affected products</p><ul className="mt-1 list-disc pl-5">{open.map((assignment) => <li key={assignment.id}>{productName(assignment)}: {
    action === "PAUSED" && assignment.status === "ACTIVE" && season.status === "ACTIVE" ? "pauses with the season"
        : `own status stays ${SEASON_STATUS_LABELS[assignment.status].toLowerCase()}`
  }</li>)}</ul></div>;
}

export function SeasonDetailView({ seasonId, canManage, canPlanCapacity, moduleAccess, enforced, today, openComplete = false }: { seasonId: string; canManage: boolean; canPlanCapacity: boolean; moduleAccess: AdminModuleAccess; enforced: boolean; today: string; /** The list's Complete season opens the dialog here, where its blockers are known (#828). */ openComplete?: boolean }) {
  const router = useRouter();
  const [detail, setDetail] = useState<SeasonDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);
  const [dialog, setDialog] = useState<OpenDialog | null>(openComplete && canManage ? { kind: "season", action: "COMPLETED" } : null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  /** A success message that waits for the reload, to add what is still missing. */
  const pendingNotice = useRef<{ text: string; missing: (detail: SeasonDetail) => string } | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const showPending = (loaded?: SeasonDetail) => {
      const pending = pendingNotice.current;
      if (!pending) return;
      pendingNotice.current = null;
      const missing = loaded ? pending.missing(loaded) : "";
      setNotice({ tone: missing ? "warning" : "success", text: `${pending.text}${missing}` });
    };
    void loadAdminQuery<SeasonDetail>({
      path: `/api/admin/seasons/${encodeURIComponent(seasonId)}`,
      scope: "season-detail",
      fallbackMessage: "Could not load the season",
      signal: controller.signal,
      readData: (data) => data && typeof data === "object" && "season" in data && "totals" in data && "assignments" in data ? data as SeasonDetail : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => { setDetail(data); setLoadError(""); showPending(data); },
      onError: (message) => { setLoadError(message); showPending(); },
    });
    return () => controller.abort();
  }, [request, seasonId]);

  const reload = () => setRequest((current) => current + 1);
  // Stable, because the confirm dialog moves focus again whenever its cancel handler changes.
  const close = useCallback(() => {
    setDialog(null);
    // `?complete=1` opens the dialog once, not again after a reload.
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const loadLatest = useCallback(() => { setDialog(null); setNotice(null); setRequest((current) => current + 1); }, []);
  const retryLoad = useCallback(() => { setLoadError(""); setRequest((current) => current + 1); }, []);
  function succeed(text: string) { setNotice({ tone: "success", text }); reload(); }
  function succeedWithSteps(text: string, missing: (detail: SeasonDetail) => string) { setNotice(null); pendingNotice.current = { text, missing }; reload(); }
  /** A refused command says why and reloads, because the reason is usually newer than the page. */
  async function runCommand(command: () => Promise<unknown>, done: () => void) {
    try { await command(); } catch (error) {
      const failure = toFormFailure(error);
      setNotice({ tone: "error", text: failure.stale ? "Someone else changed this season, so nothing was saved. The latest version is shown now." : failure.message });
      reload();
      return;
    }
    done();
  }

  const loadFailure = loadError && <ErrorActionNotice message={`${loadError}${detail ? " The page may be out of date." : ""}`} actionLabel="Try again" onAction={retryLoad} />;
  const backLink = <Link className="back-link" href="/admin/seasons">← Seasons</Link>;
  if (!detail) return <main className="shell py-6 grid gap-4">{backLink}{loadFailure || <AdminLoadingState label="Loading season…" />}</main>;

  const { season, totals, assignments } = detail;
  const path = `/${season.id}`;
  const range = formatRange(season);
  const harvest = dialog?.kind === "harvest" ? dialog.harvest : null;
  const harvestAction = dialog?.kind === "harvest" ? dialog.action : null;
  const saleDatesWarning = enforced ? "" : ` ${SALE_DATES_WARNING}`;
  const memberPath = (assignment: SeasonAssignment) => `${path}/products/${assignment.productId}`;

  /** For commands that touch several products: a refusal names the ones it is about. */
  async function sendNamed(commandPath: string, method: "POST" | "PATCH", body: object) {
    try { return await sendSeasonCommand(commandPath, method, body); } catch (error) { throw nameProducts(error, assignments); }
  }

  const start = startCopy(season);
  const openStart = () => setDialog({ kind: "start", season, harvests: assignments });

  function confirmSeasonAction(action: ClosingAction) {
    const expectedVersion = season.version;
    if (action === "DELETE") return runCommand(() => sendSeasonCommand(`${path}?expectedVersion=${expectedVersion}`, "DELETE"), () => router.push("/admin/seasons"));
    return runCommand(() => sendSeasonCommand(path, "PATCH", action === "ARCHIVE" ? { action: "archive", expectedVersion } : { action: "status", status: action, expectedVersion }), () => succeed(ACTION_COPY[action].done));
  }

  async function toggleHarvest(assignment: SeasonAssignment, status: SeasonStatus) {
    setTogglingId(assignment.id);
    await runCommand(() => sendSeasonCommand(memberPath(assignment), "PATCH", { action: "update", status, assignmentId: assignment.id, expectedVersion: assignment.version }), () => succeedWithSteps(`${productName(assignment)} is now ${SEASON_STATUS_LABELS[status].toLowerCase()}.`, (loaded) => {
      const row = loaded.assignments.find((candidate) => candidate.id === assignment.id);
      return row ? stillMissing("It", row.sale) : "";
    }));
    setTogglingId(null);
  }

  const duplicate: ActionMenuItem = { id: "duplicate", label: "Duplicate season", onClick: () => setDialog({ kind: "duplicate" }) };
  const closing = closingActions(season, assignments).map((action): ActionMenuItem => ({ id: action, label: ACTION_COPY[action].label, danger: action !== "COMPLETED", onClick: () => setDialog({ kind: "season", action }) }));
  const ended = hasEnded(season, today);
  const toggleSeason: ActionMenuItem = season.status === "ACTIVE" ? { id: "pause", label: ACTION_COPY.PAUSED.label, onClick: () => setDialog({ kind: "pause", season }) } : { id: "start", label: start.label, onClick: openStart };
  const [complete, ...afterComplete] = closing;
  const seasonActions = season.archivedAt ? { direct: [duplicate], more: closing } : {
    direct: [{ id: "edit", label: "Edit season", onClick: () => setDialog({ kind: "edit", season, harvests: assignments }) }, ended ? complete : toggleSeason],
    more: ended ? [toggleSeason, duplicate, ...afterComplete] : [duplicate, ...closing],
  };

  // A link to complete a season that someone completed meanwhile opens nothing.
  const seasonAction = dialog?.kind === "season" && !(dialog.action === "COMPLETED" && (season.archivedAt || season.status === "COMPLETED")) ? dialog.action : null;
  return <main className="shell admin-seasons pb-10">
    <div className="pt-6">{backLink}</div>
    <AdminPageHeader eyebrow="Season" title={bilingualName(season)} description={range} meta={<AdminStatusBadge {...seasonBadge(season, today)} />} />
    <div className="mt-5 grid gap-5">
      {!enforced && <SeasonsNotEnforcedNotice />}
      {loadFailure}
      {notice && <AdminNotice tone={notice.tone} live>{notice.text}</AdminNotice>}
      {ended && <AdminNotice><strong>This season has ended.</strong> Its last day was {formatStorefrontDate(season.endDate, "en")}, and it is still {SEASON_STATUS_LABELS[season.status].toLowerCase()}. Complete it when its orders are finished.</AdminNotice>}
      <PauseReason label="Season" record={season} />
      {season.notes && <p>{season.notes}</p>}
      {canManage && <Actions name="Season" {...seasonActions} />}

      {assignments.length > 0 && <SeasonProgress totals={totals} />}

      <section className="grid gap-3" aria-labelledby="season-products">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="season-products" className="text-xl font-bold">Products</h2>{canManage && !season.archivedAt && <button type="button" className="btn" onClick={() => setDialog({ kind: "add" })}>Add products</button>}</div>
        {!assignments.length && <AdminEmptyState title="No products in this season" description={canManage && !season.archivedAt ? "Add the berries you harvest in it." : undefined} />}
        <ul className="grid gap-3" aria-label="Products in this season">{assignments.map((assignment) => {
          const name = productName(assignment);
          const editable = canManage && !season.archivedAt;
          const toggle = harvestToggle(assignment.status);
          const stepAction = (step: SeasonAssignment["sale"]["missing"][number]) => {
            if (step === "NO_CAPACITY" || step === "NO_OPEN_DAY") return canPlanCapacity && <Link className="btn btn-secondary" href={availabilityHref(assignment, season.id, { today, enforced })}>Plan capacity</Link>;
            if (!editable) return null;
            if (step === "SEASON_NOT_STARTED" || step === "SEASON_PAUSED") return <button type="button" className="btn btn-secondary" onClick={openStart}>{start.label}</button>;
            if (toggle && (step === "HARVEST_NOT_STARTED" || step === "HARVEST_PAUSED")) return <button type="button" className="btn btn-secondary" disabled={togglingId !== null} onClick={() => void toggleHarvest(assignment, toggle.next)}>{toggle.label}</button>;
            return null;
          };
          const links = [
            { label: "Availability", href: availabilityHref(assignment, season.id, { today, enforced }) },
            { label: "Orders", href: ordersHref(assignment, season.id) },
          ].filter(({ href }) => canOpenAdminHref(href, moduleAccess));
          const openHarvest = (action: "edit" | "pause" | "archive" | "remove") => () => setDialog({ kind: "harvest", harvest: assignment, action });
          const harvestActions: { direct: ActionMenuItem[]; more: ActionMenuItem[] } = {
            direct: !editable || assignment.archivedAt ? [] : [
              { id: "edit", label: "Edit harvest", onClick: openHarvest("edit") },
              ...(toggle && !toggleIsStep(assignment.sale) ? [{ id: "toggle", label: toggle.label, disabled: togglingId !== null, onClick: toggle.next === "PAUSED" ? openHarvest("pause") : () => void toggleHarvest(assignment, toggle.next) }] : []),
            ],
            more: [
              ...(assignment.archivedAt ? [] : [{ id: "archive", label: "Archive harvest", danger: true, onClick: openHarvest("archive") }]),
              ...(editable && !assignment.usage?.hasSales ? [{ id: "remove", label: "Remove from season", danger: true, onClick: openHarvest("remove") }] : []),
            ],
          };
          return <li key={assignment.id}><AdminRecordCard className="grid gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><h3 className="font-bold">{name}</h3><p className="muted text-sm">{formatRange(assignment)} · {assignment.targetVolumeMl === null ? "No target" : `Target ${litres(assignment.targetVolumeMl)}`}</p></div>
              <HarvestSaleBadge sale={assignment.sale} />
            </div>
            <HarvestSaleSteps name={name} sale={assignment.sale} action={stepAction} />
            <Figures label={`${name} totals`} rows={[
              ["Planned", litres(assignment.plannedVolumeMl ?? 0)],
              ["Last planned day", assignment.lastPlannedDate ? formatStorefrontDate(assignment.lastPlannedDate, "en") : "None"],
              ["Reserved", litres(assignment.reservedVolumeMl ?? 0)],
              ...(assignment.orderMetrics ? [["Ordered", litres(assignment.orderMetrics.orderedVolumeMl)], ["Fulfilled", litres(assignment.orderMetrics.fulfilledVolumeMl)]] as Array<[string, string]> : []),
              ...(assignment.orderMetrics && assignment.targetVolumeMl !== null ? [["Progress", targetProgress(assignment.orderMetrics.fulfilledVolumeMl, assignment.targetVolumeMl)]] as Array<[string, string]> : []),
            ]} />
            <PauseReason label="Harvest" record={assignment} />
            {assignment.notes && <p className="text-sm">{assignment.notes}</p>}
            {links.length > 0 && <div className="flex flex-wrap gap-4">{links.map((link) => <Link key={link.label} className="inline-flex min-h-11 items-center underline sm:min-h-6" href={link.href} aria-label={`${link.label}: ${name}`}>{link.label}</Link>)}</div>}
            {canManage && <Actions name={name} {...harvestActions} />}
          </AdminRecordCard></li>;
        })}</ul>
      </section>
    </div>

    {dialog?.kind === "edit" && <SeasonFormDialog title="Edit season" description="Harvests that do not fit new dates can move with the season." harvests={dialog.harvests} harvestNote={saleDatesWarning.trim() || undefined} initial={{ ...dialog.season, notes: dialog.season.notes ?? "" }} submitLabel="Save season" onClose={close} onLoadLatest={loadLatest} onSave={async ({ nameFi, nameEn, startDate, endDate, notes }, harvests) => {
      const body = { action: "update", expectedVersion: dialog.season.version, nameFi, nameEn, startDate, endDate, notes, ...(harvests.length > 0 && { harvests }) };
      try { await sendSeasonCommand(path, "PATCH", body); } catch (error) {
        throw nameProducts(asStaleSeasonForm(error, dialog.harvests, harvests.map((harvest) => harvest.assignmentId)), dialog.harvests);
      }
      close();
      succeed(harvests.length ? `Season saved with new dates for ${harvests.length} ${harvests.length === 1 ? "harvest" : "harvests"}.` : "Season saved.");
    }} />}
    {dialog?.kind === "duplicate" && <SeasonFormDialog title="Duplicate season" description="Copies the products that are not archived, with their harvest dates moved by the same number of days, targets and notes. Everything starts as upcoming. Orders and capacity are not copied, and current sales do not change." initial={{ nameFi: season.nameFi, nameEn: season.nameEn, startDate: nextYear(season.startDate), endDate: nextYear(season.endDate), notes: season.notes ?? "" }} submitLabel="Duplicate season" onClose={close} onSave={async (values) => {
      const copy = await sendNamed("", "POST", { action: "clone", sourceSeasonId: season.id, ...values }) as { season: SharedSeason };
      router.push(`/admin/seasons/${copy.season.id}`);
    }} />}
    {dialog?.kind === "add" && <AddProductsDialog season={season} enforced={enforced} onAdded={(count) => succeed(`${count} ${count === 1 ? "product" : "products"} added.`)} onClose={close} />}
    {harvest && harvestAction === "edit" && <AssignmentFormDialog title={`Edit ${productName(harvest)} harvest`} description={saleDatesWarning.trim() || undefined} seasonRange={range} initial={toAssignmentValues(harvest)} onClose={close} onLoadLatest={loadLatest} onSave={async (payload) => {
      await sendSeasonCommand(memberPath(harvest), "PATCH", { action: "update", assignmentId: harvest.id, expectedVersion: harvest.version, ...payload });
      close();
      succeed(`${productName(harvest)} harvest saved.`);
    }} />}
    {dialog?.kind === "start" && <StartSeasonDialog title={startCopy(dialog.season).title} description={startCopy(dialog.season).description} submitLabel={startCopy(dialog.season).label} season={dialog.season} harvests={dialog.harvests} enforced={enforced} onClose={close} onLoadLatest={loadLatest} onSave={async (harvests) => {
      try { await sendSeasonCommand(path, "PATCH", { action: "status", status: "ACTIVE", expectedVersion: dialog.season.version, ...(harvests.length > 0 && { harvests }) }); } catch (error) { throw nameProducts(error, dialog.harvests); }
      close();
      succeedWithSteps(startCopy(dialog.season).done, (loaded) => loaded.assignments.map((row) => stillMissing(productName(row), row.sale)).join(""));
    }} />}
    {dialog?.kind === "pause" && <PauseDialog title={ACTION_COPY.PAUSED.title} description={`${ACTION_COPY.PAUSED.description}${salesEffect("PAUSED", enforced)}`} submitLabel={ACTION_COPY.PAUSED.label} onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await sendSeasonCommand(path, "PATCH", { action: "status", status: "PAUSED", reason, expectedVersion: dialog.season.version });
      close();
      succeed(ACTION_COPY.PAUSED.done);
    }}><SeasonActionImpact action="PAUSED" season={season} assignments={assignments} /></PauseDialog>}
    {harvest && harvestAction === "pause" && <PauseDialog {...pauseHarvestCopy(productName(harvest), enforced)} onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await sendSeasonCommand(memberPath(harvest), "PATCH", { action: "update", status: "PAUSED", reason, assignmentId: harvest.id, expectedVersion: harvest.version });
      close();
      succeed(`${productName(harvest)} is now paused.`);
    }} />}
    <AdminConfirmDialog open={seasonAction !== null} eyebrow="Season" title={seasonAction ? ACTION_COPY[seasonAction].title : ""} description={seasonAction ? `${ACTION_COPY[seasonAction].description}${salesEffect(seasonAction, enforced)}` : ""} confirmLabel={seasonAction ? ACTION_COPY[seasonAction].label : ""} destructive={seasonAction === "ARCHIVE" || seasonAction === "DELETE"} blocked={seasonAction !== null && seasonBlockers(seasonAction, assignments).length > 0} onCancel={close} onConfirm={async () => { if (seasonAction) await confirmSeasonAction(seasonAction); close(); }}>
      {seasonAction && <SeasonActionImpact action={seasonAction} season={season} assignments={assignments} />}
    </AdminConfirmDialog>
    <HarvestCloseDialogs action={harvestAction === "archive" || harvestAction === "remove" ? harvestAction : null} harvest={harvest} enforced={enforced} onCancel={close}
      archiveTitle={`Archive ${harvest ? productName(harvest) : ""} harvest?`}
      remove={{ title: `Remove ${harvest ? productName(harvest) : ""} from this season?`, description: "This permanently deletes its harvest dates, target and notes here. The product itself stays in the catalog.", label: "Remove from season" }}
      onConfirm={async (action) => {
        if (harvest) await (action === "archive"
          ? runCommand(() => sendSeasonCommand(memberPath(harvest), "PATCH", { action: "archive", assignmentId: harvest.id, expectedVersion: harvest.version }), () => succeed(`${productName(harvest)} harvest archived.`))
          : runCommand(() => sendSeasonCommand(`${memberPath(harvest)}?assignmentId=${encodeURIComponent(harvest.id)}&expectedVersion=${harvest.version}`, "DELETE"), () => succeed(`${productName(harvest)} removed.`)));
        close();
      }} />
  </main>;
}
