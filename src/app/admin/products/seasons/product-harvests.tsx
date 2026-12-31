"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import type { SaleGap } from "@/domain/harvest-sale-state";
import { availabilityHref, canSellAgain, gapReasons, gapsAfterHarvestStart, harvestDates, harvestSaleText, litres, loadedOf, loadedQuery, seasonDates, sendSeasonCommand, stillApplies, targetProgress, toFormFailure, type HeldDays } from "../../seasons/season-model";
import { CloseHarvestDialog, HarvestDialog, LATEST_LOADED, PauseDialog } from "../../seasons/season-dialogs";
import { Figures, harvestMenu, HarvestSteps, harvestState, PauseNote, startHarvestLabel, StateBadge } from "../../seasons/season-parts";
import { seasonUrl } from "../../seasons/season-url";
import { SellAgainDialog } from "../../seasons/sell-again-dialog";
import { adminRequest } from "../../shared/admin-response";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu } from "../../ui/admin-row-action-menu";
import { PlanHarvestDialog } from "./plan-harvest-dialog";
import { loadSeasonList, loadSeasonSummary, type ProductHarvest, type SeasonSummary } from "./season-query";
import "../../seasons/seasons.css";

/** An edit keeps the record it opened with, so a reload behind it cannot pair old values with a newer version. */
type OpenDialog = { kind: "add" } | { kind: "edit" | "pause" | "archive" | "remove" | "again"; harvest: ProductHarvest };

const harvestName = (harvest: ProductHarvest) => (harvest.season ?? harvest).nameEn;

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

  if (error) return <AdminNote kind="blocking-error" title="The figures did not load." text={error} action={<AdminButton size="small" onClick={() => { setError(""); setRequest((current) => current + 1); }}>Try again</AdminButton>} />;
  if (!summary) return <p role="status">Loading the figures</p>;
  return <Figures label={`${harvestName(harvest)} figures`} rows={[
    ["Planned days", String(summary.availabilityDays)],
    ["Planned", litres(summary.plannedVolumeMl)],
    ["Reserved", litres(summary.reservedVolumeMl)],
    ["Left", litres(summary.remainingVolumeMl)],
    ...(summary.orderCount === null ? [] : [["Orders", String(summary.orderCount)]] as Array<[string, string]>),
    ...(summary.orderedVolumeMl === null ? [] : [["Ordered", litres(summary.orderedVolumeMl)]] as Array<[string, string]>),
    ...(summary.fulfilledVolumeMl === null ? [] : [["Handed over", litres(summary.fulfilledVolumeMl)], ...(harvest.targetVolumeMl === null ? [] : [["Of the target", targetProgress(summary.fulfilledVolumeMl, harvest.targetVolumeMl)]])] as Array<[string, string]>),
  ]} />;
}

/** One product's harvests across seasons. Season names, dates and status change only in Seasons. */
export function ProductHarvests({ productId, berry, canManage, canPlanCapacity, enforced, today, onChanged, onVisibility }: { productId: string; /** Its name, for the days its harvests hold. */ berry: string; canManage: boolean; canPlanCapacity: boolean; enforced: boolean; today: string; onChanged: () => void; /** Shows the setting that decides who can order. */ onVisibility: () => void }) {
  const [harvests, setHarvests] = useState<ProductHarvest[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [failure, setFailure] = useState<{ title: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [totalsId, setTotalsId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void loadSeasonList({
      productId,
      signal: controller.signal,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => { setHarvests(data); setLoadError(""); },
      onError: setLoadError,
    });
    return () => controller.abort();
  }, [productId, request]);

  const reload = () => setRequest((current) => current + 1);
  /** Closes only the dialog this render shows, so a harvest that finishes starting leaves a form opened meanwhile. */
  const close = () => setDialog((current) => current === dialog ? null : current);
  /** The open form goes on with the latest version of its harvest, or closes when it no longer applies (#1287). */
  async function loadLatest() {
    if (!dialog || (dialog.kind !== "edit" && dialog.kind !== "pause" && dialog.kind !== "again")) return;
    const latest = await adminRequest<ProductHarvest[]>(`/api/admin/products/${encodeURIComponent(productId)}/seasons`);
    const harvest = latest.find(({ id }) => id === dialog.harvest.id);
    const next = harvest && stillApplies(dialog.kind, harvest, harvest.season, today) ? { ...dialog, harvest } : null;
    setHarvests(latest);
    setDialog((current) => current === dialog ? next : current);
    if (next) showAdminToast(LATEST_LOADED);
    setFailure(null);
  }
  /** The form in use stays open. */
  const seasonSaved = () => { reload(); onChanged(); };
  function succeed(text: string) { setFailure(null); close(); showAdminToast(text); reload(); onChanged(); }

  /** The days this berry's other harvests hold, for a harvest that is not `except`. */
  const heldDays = (except?: string): HeldDays[] => (harvests ?? []).filter(({ id }) => id !== except).map((harvest) => ({ startDate: harvest.startDate, endDate: harvest.endDate, seasonName: harvestName(harvest) }));

  function send(harvest: ProductHarvest, method: "PATCH" | "DELETE", body?: object) {
    const path = `/api/admin/products/${encodeURIComponent(productId)}/seasons/${encodeURIComponent(harvest.id)}`;
    return adminRequest(body ? path : `${path}?${loadedQuery(harvest)}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify({ ...loadedOf(harvest), ...body }),
    }, "The harvest could not be saved");
  }

  /** A refused command says why and reloads, because the reason is usually newer than the page. */
  async function run(command: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    try { await command(); } catch (error) {
      const refused = toFormFailure(error, "this harvest");
      setFailure({ title: "Nothing was saved.", text: refused.stale ? `${refused.changed} The latest version is shown now.` : refused.message });
      close();
      reload();
      return;
    } finally { setBusy(false); }
    succeed(done);
  }
  function start(harvest: ProductHarvest) {
    const left = gapsAfterHarvestStart(harvest.sale);
    return run(() => send(harvest, "PATCH", { action: "update", status: "ACTIVE" }), `Harvest in ${harvestName(harvest)} ${harvest.status === "PAUSED" ? "resumed" : "started"}${left.length > 0 ? `. It cannot be ordered yet: ${gapReasons(left)}.` : ""}`);
  }

  /** Opens the form that sells a harvest that sold and ran out again (#1248), for staff who may change both its days and its litres. */
  const sellAgain = (harvest: ProductHarvest) => canManage && canPlanCapacity && enforced && canSellAgain(harvest, harvest.season, today) ? () => setDialog({ kind: "again", harvest }) : null;
  function stepAction(harvest: ProductHarvest, editable: boolean, step: SaleGap) {
    const again = sellAgain(harvest);
    if ((step === "NO_CAPACITY" || step === "NO_OPEN_DAY") && again) return <AdminButton size="small" onClick={again}>Sell again</AdminButton>;
    if (step === "NO_CAPACITY" || step === "NO_OPEN_DAY") return canPlanCapacity && (harvest.season || !enforced) && <AdminButtonLink size="small" href={availabilityHref(harvest, today, true)}>Plan litres</AdminButtonLink>;
    if (!editable) return null;
    if (step === "STAFF_ONLY") return <AdminButton size="small" onClick={onVisibility}>Change</AdminButton>;
    if (harvest.season && (step === "SEASON_NOT_STARTED" || step === "SEASON_PAUSED")) return <AdminButtonLink size="small" href={seasonUrl(harvest.season.id)}>Open season</AdminButtonLink>;
    if (harvest.status !== "COMPLETED" && (step === "HARVEST_NOT_STARTED" || step === "HARVEST_PAUSED")) return <AdminButton size="small" onClick={() => void start(harvest)}>{startHarvestLabel(harvest)}</AdminButton>;
    return null;
  }
  const chosen = dialog && dialog.kind !== "add" ? dialog.harvest : null;
  const chosenName = chosen ? `the harvest in ${harvestName(chosen)}` : "";
  return <div className="ui-harvests">
    <div className="ui-harvests-head"><p>The days customers can order this berry. Each season has one harvest of it.</p>{canManage && harvests && <AdminButton size="small" icon={<Plus aria-hidden="true" />} onClick={() => setDialog({ kind: "add" })}>Plan harvest</AdminButton>}</div>
    {failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />}
    {loadError && <AdminNote kind="blocking-error" title={harvests ? "The list may be out of date." : "The harvests did not load."} text={loadError} action={<AdminButton size="small" onClick={() => { setLoadError(""); reload(); }}>Try again</AdminButton>} />}
    {!harvests && !loadError && <p role="status">Loading the harvests</p>}
    {harvests && !harvests.length && <p>Not in any season. {enforced ? "Customers cannot order it until it has a harvest." : "Until it has a harvest, it sells on its own dates below."}</p>}
    {harvests && harvests.length > 0 && <ul aria-label="Harvests of this product">{harvests.map((harvest) => {
      const name = harvestName(harvest);
      const editable = canManage && !harvest.season?.archivedAt;
      const open = (kind: "edit" | "pause" | "archive" | "remove") => () => setDialog({ kind, harvest });
      const menu = canManage ? harvestMenu(harvest, { editable, removeLabel: "Remove harvest", on: { edit: open("edit"), pause: open("pause"), archive: open("archive"), remove: open("remove"), start: () => void start(harvest) } }) : [];
      const showsTotals = totalsId === harvest.id;
      const sale = harvestSaleText(harvest, seasonDates);
      // Its steps offer it while litres are what is missing.
      const again = !harvest.sale.missing.some((gap) => gap === "NO_CAPACITY" || gap === "NO_OPEN_DAY") && sellAgain(harvest);
      return <li key={harvest.id}>
        <header>
          <div><h3>{harvest.season ? <Link href={seasonUrl(harvest.season.id)}>{name}</Link> : name}</h3><p>{sale.dates} · {harvest.targetVolumeMl === null ? "No target" : `${litres(harvest.targetVolumeMl)} target`}</p>{sale.onSale && <p>{sale.onSale}</p>}</div>
          <StateBadge state={harvestState(harvest.sale)} />
          {again && <AdminButton size="small" onClick={again}>Sell again</AdminButton>}
          {menu.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${name}`} items={menu} />}
        </header>
        <HarvestSteps name={name} sale={harvest.sale} action={(step) => stepAction(harvest, editable, step)} />
        {!harvest.season && <p>This older harvest is not in a season yet.{enforced ? " It cannot sell until it is." : ""}</p>}
        {harvest.season && <PauseNote title="The whole season is paused." record={harvest.season} />}
        <PauseNote title="Only this harvest is paused." record={harvest} />
        {harvest.notes && <p>{harvest.notes}</p>}
        <div><AdminButton kind="quiet" size="small" className="ui-season-link" aria-expanded={showsTotals} onClick={() => setTotalsId(showsTotals ? null : harvest.id)}>{showsTotals ? "Hide figures" : "Show figures"}</AdminButton></div>
        {showsTotals && <HarvestTotals productId={productId} harvest={harvest} />}
      </li>;
    })}</ul>}

    {dialog?.kind === "add" && harvests && <PlanHarvestDialog productId={productId} berry={berry} harvests={harvests} others={heldDays()} enforced={enforced} canPlanLitres={canPlanCapacity && enforced} today={today} onClose={close} onSeasonSaved={seasonSaved} onEdit={(harvest) => setDialog({ kind: "edit", harvest })} onAdded={(season) => succeed(`${berry} is planned in ${season}`)} />}
    {dialog?.kind === "edit" && <HarvestDialog title={`Edit ${chosenName}`} berry={berry} season={dialog.harvest.season} harvest={dialog.harvest} others={heldDays(dialog.harvest.id)} enforced={enforced} onClose={close} onLoadLatest={loadLatest} onSeasonSaved={seasonSaved} onSave={async (payload) => {
      await send(dialog.harvest, "PATCH", { action: "update", ...payload });
      succeed(`Harvest in ${harvestName(dialog.harvest)} saved`);
    }} />}
    {dialog?.kind === "again" && dialog.harvest.season && <SellAgainDialog berry={berry} harvest={dialog.harvest} season={dialog.harvest.season} others={heldDays(dialog.harvest.id)} today={today} onClose={close} onLoadLatest={loadLatest} onSave={async (payload) => {
      await sendSeasonCommand(`/${encodeURIComponent(dialog.harvest.season!.id)}/products/${encodeURIComponent(productId)}`, "PATCH", { action: "sell_again", assignmentId: dialog.harvest.id, ...payload });
      succeed(`${berry} is on sale again, ${harvestDates({ startDate: payload.dates[0], endDate: payload.dates.at(-1)! })}`);
    }} />}
    {dialog?.kind === "pause" && <PauseDialog title={`Pause ${chosenName}?`} submitLabel="Pause harvest" onClose={close} onLoadLatest={loadLatest} onSave={async (reason) => {
      await send(dialog.harvest, "PATCH", { action: "update", status: "PAUSED", reason });
      succeed(`Harvest in ${harvestName(dialog.harvest)} paused`);
    }} />}
    {(dialog?.kind === "archive" || dialog?.kind === "remove") && <CloseHarvestDialog action={dialog.kind} harvest={dialog.harvest} name={chosenName} enforced={enforced} onCancel={close}
      removal={{ title: `Remove ${chosenName}?`, text: "This product's harvest days, target, note and unused litres there are deleted for good. The product and the season stay.", label: "Remove harvest" }}
      onConfirm={() => dialog.kind === "archive"
        ? run(() => send(dialog.harvest, "PATCH", { action: "archive" }), `Harvest in ${harvestName(dialog.harvest)} archived`)
        : run(() => send(dialog.harvest, "DELETE"), `Harvest in ${harvestName(dialog.harvest)} removed`)} />}
  </div>;
}
