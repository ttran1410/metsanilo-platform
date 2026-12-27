"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminEmptyState, AdminLoadingState, AdminNotice, AdminRecordCard } from "../../presentation";
import { adminRequest } from "../../shared/admin-response";
import { HarvestCloseDialogs, HarvestSaleBadge, HarvestSaleSteps, harvestToggle, pauseHarvestCopy, PauseReason, toAssignmentValues, toggleIsStep } from "../../seasons/harvest-controls";
import { AssignmentFormDialog, ErrorActionNotice, PauseDialog, toFormFailure } from "../../seasons/season-forms";
import { availabilityHref, formatRange, litres, SALE_DATES_WARNING, SEASON_STATUS_LABELS, bilingualName, stillMissing, targetProgress, type SeasonStatus } from "../../seasons/season-model";
import { AddToSeasonDialog } from "./add-to-season-dialog";
import { loadSeasonList, loadSeasonSummary, type ProductHarvest, type SeasonSummary } from "./season-query";

/** An edit keeps the record it opened with, so a reload behind it cannot pair old values with a newer version. */
type OpenDialog = { kind: "add" } | { kind: "edit" | "pause" | "archive" | "remove"; harvest: ProductHarvest };

const harvestName = (harvest: ProductHarvest) => bilingualName(harvest.season ?? harvest);

/** Capacity and order totals of one harvest, loaded when staff open them. */
function HarvestTotals({ productId, harvest }: { productId: string; harvest: ProductHarvest }) {
  const [summary, setSummary] = useState<SeasonSummary | null>(null);
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadSeasonSummary({ productId, seasonId: harvest.id, signal: controller.signal, isCurrentRequest: () => !controller.signal.aborted, onSuccess: setSummary, onError: setError });
    return () => controller.abort();
  }, [harvest.id, productId, request]);

  const retry = useCallback(() => { setError(""); setRequest((current) => current + 1); }, []);
  if (error) return <ErrorActionNotice message={error} actionLabel="Try again" onAction={retry} />;
  if (!summary) return <AdminLoadingState label="Loading totals…" />;
  const totals = [
    ["Planned days", String(summary.availabilityDays)],
    ["Planned", litres(summary.plannedVolumeMl)],
    ["Reserved", litres(summary.reservedVolumeMl)],
    ["Remaining", litres(summary.remainingVolumeMl)],
    ...(summary.orderCount === null ? [] : [["Orders", String(summary.orderCount)]]),
    ...(summary.orderedVolumeMl === null ? [] : [["Ordered", litres(summary.orderedVolumeMl)]]),
    ...(summary.fulfilledVolumeMl === null ? [] : [["Fulfilled", litres(summary.fulfilledVolumeMl)], ...(harvest.targetVolumeMl === null ? [] : [["Progress", targetProgress(summary.fulfilledVolumeMl, harvest.targetVolumeMl)]])]),
  ];
  return <dl className="flex flex-wrap gap-4 text-sm">{totals.map(([label, value]) => <div key={label}><dt className="muted">{label}</dt><dd className="ops-tabular font-bold">{value}</dd></div>)}</dl>;
}

/** One product's harvests across seasons. Season names, dates and status change only in Seasons. */
export function ProductHarvests({ productId, canManage, canPlanCapacity, enforced, today, onChanged }: { productId: string; canManage: boolean; canPlanCapacity: boolean; enforced: boolean; today: string; onChanged: () => void }) {
  const [harvests, setHarvests] = useState<ProductHarvest[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  /** A success message that waits for the reload, to add what is still missing. */
  const pendingNotice = useRef<{ text: string; harvestId: string } | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [totalsId, setTotalsId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const showPending = (loaded: ProductHarvest[] = []) => {
      const pending = pendingNotice.current;
      if (!pending) return;
      pendingNotice.current = null;
      const harvest = loaded.find((candidate) => candidate.id === pending.harvestId);
      const missing = harvest ? stillMissing("It", harvest.sale) : "";
      setNotice({ tone: missing ? "warning" : "success", text: `${pending.text}${missing}` });
    };
    void loadSeasonList({
      productId,
      signal: controller.signal,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => { setHarvests(data); setLoadError(""); showPending(data); },
      onError: (message) => { setLoadError(message); showPending(); },
    });
    return () => controller.abort();
  }, [productId, request]);

  const reload = () => setRequest((current) => current + 1);
  // Stable, because the confirm dialog moves focus again whenever its cancel handler changes.
  const close = useCallback(() => setDialog(null), []);
  const loadLatest = useCallback(() => { setDialog(null); setNotice(null); setRequest((current) => current + 1); }, []);
  const retryLoad = useCallback(() => { setLoadError(""); setRequest((current) => current + 1); }, []);
  function succeed(text: string) { setNotice({ tone: "success", text }); reload(); onChanged(); }

  function send(harvest: ProductHarvest, method: "PATCH" | "DELETE", body?: object) {
    const path = `/api/admin/products/${encodeURIComponent(productId)}/seasons/${encodeURIComponent(harvest.id)}`;
    return adminRequest(body ? path : `${path}?expectedVersion=${harvest.version}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify({ ...body, expectedVersion: harvest.version }),
    }, "The harvest could not be saved");
  }

  /** A refused command says why and reloads, because the reason is usually newer than the page. */
  async function runCommand(command: () => Promise<unknown>, done: string | (() => void)) {
    try { await command(); } catch (error) {
      const failure = toFormFailure(error);
      setNotice({ tone: "error", text: failure.stale ? "Someone else changed this harvest, so nothing was saved. The latest version is shown now." : failure.message });
      reload();
      return;
    }
    if (typeof done === "string") succeed(done); else done();
  }

  async function toggle(harvest: ProductHarvest, status: SeasonStatus) {
    setTogglingId(harvest.id);
    await runCommand(() => send(harvest, "PATCH", { action: "update", status }), () => {
      setNotice(null);
      pendingNotice.current = { text: `The ${harvestName(harvest)} harvest is now ${SEASON_STATUS_LABELS[status].toLowerCase()}.`, harvestId: harvest.id };
      reload();
      onChanged();
    });
    setTogglingId(null);
  }

  const chosen = dialog && dialog.kind !== "add" ? dialog.harvest : null;
  return <section className="card p-4 md:p-5 grid gap-4" aria-labelledby="product-harvests">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 id="product-harvests" className="text-base font-bold text-ink">Harvests</h3><p className="muted text-sm">Season names and dates are changed in <Link className="underline" href="/admin/seasons">Seasons</Link>.</p></div>
      {canManage && harvests && <button type="button" className="btn" onClick={() => setDialog({ kind: "add" })}>Add to season</button>}
    </div>
    {notice && <AdminNotice tone={notice.tone} live>{notice.text}</AdminNotice>}
    {loadError && <ErrorActionNotice message={`${loadError}${harvests ? " The list may be out of date." : ""}`} actionLabel="Try again" onAction={retryLoad} />}
    {!harvests && !loadError && <AdminLoadingState label="Loading harvests…" />}
    {harvests && !harvests.length && <AdminEmptyState title="Not in any season" description={enforced ? "You can prepare this product, but customers cannot order it until it has a harvest." : "Until it has a harvest, this product sells on its own sale dates below."} />}
    {harvests && harvests.length > 0 && <ul className="grid gap-3" aria-label="Harvests of this product">{harvests.map((harvest) => {
      const name = harvestName(harvest);
      const editable = canManage && !harvest.season?.archivedAt;
      const toggleAction = harvestToggle(harvest.status);
      const stepAction = (step: ProductHarvest["sale"]["missing"][number]) => {
        if (step === "NO_CAPACITY" || step === "NO_OPEN_DAY") return canPlanCapacity && (harvest.season || !enforced) && <Link className="btn btn-secondary" href={availabilityHref(harvest, harvest.season?.id ?? "", { today, enforced })}>Plan capacity</Link>;
        if (!editable) return null;
        if (harvest.season && (step === "SEASON_NOT_STARTED" || step === "SEASON_PAUSED")) return <Link className="btn btn-secondary" href={`/admin/seasons/${harvest.season.id}`}>Open season</Link>;
        if (toggleAction && (step === "HARVEST_NOT_STARTED" || step === "HARVEST_PAUSED")) return <button type="button" className="btn btn-secondary" disabled={togglingId !== null} onClick={() => void toggle(harvest, toggleAction.next)}>{toggleAction.label}</button>;
        return null;
      };
      return <li key={harvest.id}><AdminRecordCard className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="font-bold">{harvest.season ? <Link className="underline" href={`/admin/seasons/${harvest.season.id}`}>{name}</Link> : name}</h4>
            <p className="muted text-sm">{formatRange(harvest)} · {harvest.targetVolumeMl === null ? "No target" : `Target ${litres(harvest.targetVolumeMl)}`}</p>
          </div>
          <HarvestSaleBadge sale={harvest.sale} />
        </div>
        <HarvestSaleSteps name={name} sale={harvest.sale} action={stepAction} />
        {!harvest.season && <p className="text-sm">This older harvest is not linked to a season yet.{enforced ? " It cannot sell until it is." : ""}</p>}
        {harvest.season && <PauseReason label="Season" record={harvest.season} />}
        <PauseReason label="Harvest" record={harvest} />
        {harvest.notes && <p className="text-sm">{harvest.notes}</p>}
        {totalsId === harvest.id && <HarvestTotals productId={productId} harvest={harvest} />}
        <div className="flex flex-wrap gap-2" role="group" aria-label={`${name} harvest actions`}>
          <button type="button" className="btn btn-secondary" aria-expanded={totalsId === harvest.id} onClick={() => setTotalsId((current) => current === harvest.id ? null : harvest.id)}>{totalsId === harvest.id ? "Hide totals" : "Show totals"}</button>
          {editable && !harvest.archivedAt && <button type="button" className="btn btn-secondary" onClick={() => setDialog({ kind: "edit", harvest })}>Edit harvest</button>}
          {editable && !harvest.archivedAt && toggleAction && !toggleIsStep(harvest.sale) && <button type="button" className="btn btn-secondary" disabled={togglingId !== null} onClick={() => toggleAction.next === "PAUSED" ? setDialog({ kind: "pause", harvest }) : void toggle(harvest, toggleAction.next)}>{toggleAction.label}</button>}
          {canManage && !harvest.archivedAt && <button type="button" className="btn btn-secondary" onClick={() => setDialog({ kind: "archive", harvest })}>Archive harvest</button>}
          {editable && <button type="button" className="btn btn-secondary" onClick={() => setDialog({ kind: "remove", harvest })}>Remove harvest</button>}
        </div>
      </AdminRecordCard></li>;
    })}</ul>}

    {dialog?.kind === "add" && <AddToSeasonDialog productId={productId} memberSeasonIds={(harvests ?? []).flatMap((harvest) => harvest.season ? [harvest.season.id] : [])} enforced={enforced} onClose={close} onAdded={(label) => { close(); succeed(`Added to ${label}.`); }} />}
    {dialog?.kind === "edit" && <AssignmentFormDialog title={`Edit ${harvestName(dialog.harvest)} harvest`} description={enforced ? undefined : SALE_DATES_WARNING} seasonRange={dialog.harvest.season ? formatRange(dialog.harvest.season) : undefined} initial={toAssignmentValues(dialog.harvest)} onClose={close} onLoadLatest={loadLatest} onSave={async (payload) => {
      await send(dialog.harvest, "PATCH", { action: "update", ...payload });
      close();
      succeed(`${harvestName(dialog.harvest)} harvest saved.`);
    }} />}
    {dialog?.kind === "pause" && <PauseDialog {...pauseHarvestCopy(harvestName(dialog.harvest), enforced)} onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await send(dialog.harvest, "PATCH", { action: "update", status: "PAUSED", reason });
      close();
      succeed(`The ${harvestName(dialog.harvest)} harvest is now paused.`);
    }} />}
    <HarvestCloseDialogs action={dialog?.kind === "archive" || dialog?.kind === "remove" ? dialog.kind : null} harvest={chosen} enforced={enforced} onCancel={close}
      archiveTitle={`Archive the ${chosen ? harvestName(chosen) : ""} harvest?`}
      remove={{ title: `Remove the ${chosen ? harvestName(chosen) : ""} harvest?`, description: "This permanently deletes this product's harvest dates, target, notes and unused days there. The product and the season stay.", label: "Remove harvest" }}
      onConfirm={async (action) => {
        if (chosen) await (action === "archive"
          ? runCommand(() => send(chosen, "PATCH", { action: "archive" }), `${harvestName(chosen)} harvest archived.`)
          : runCommand(() => send(chosen, "DELETE"), `${harvestName(chosen)} harvest removed.`));
        close();
      }} />
  </section>;
}
