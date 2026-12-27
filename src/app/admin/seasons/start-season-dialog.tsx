"use client";

import { useState } from "react";
import { AdminNotice } from "../presentation";
import { FormDialog, useSave } from "./season-forms";
import { productName, SALE_DATES_WARNING, SALE_GAP_REASONS, SEASON_STATUS_LABELS, type SeasonAssignment, type SharedSeason } from "./season-model";

export type HarvestStart = { assignmentId: string; expectedVersion: number };

/** What still stops orders once the season and this harvest are active. */
const gapsAfterStart = (harvest: SeasonAssignment) => harvest.sale.missing.filter((gap) => !["SEASON_NOT_STARTED", "SEASON_PAUSED", "HARVEST_NOT_STARTED", "HARVEST_PAUSED"].includes(gap));

/**
 * Activates a season together with the products staff choose (#821). Upcoming products are ticked when the season starts
 * for the first time; resuming or reopening it changes no product unless staff tick it. `season` and `harvests` are the
 * records the dialog opened with.
 */
export function StartSeasonDialog({ season, harvests, enforced, onSave, ...dialog }: { title: string; description: string; submitLabel: string; season: SharedSeason; harvests: SeasonAssignment[]; enforced: boolean; onSave: (starts: HarvestStart[]) => Promise<void>; onClose: () => void; onLoadLatest: () => void }) {
  const open = harvests.filter((harvest) => !harvest.archivedAt);
  const active = open.filter((harvest) => harvest.status === "ACTIVE");
  const waiting = open.filter((harvest) => (harvest.status === "UPCOMING" || harvest.status === "PAUSED") && harvest.sale.state !== "ENDED");
  const [chosen, setChosen] = useState<string[]>(() => season.status === "UPCOMING" ? waiting.filter((harvest) => harvest.status === "UPCOMING").map((harvest) => harvest.id) : []);
  const starts = waiting.filter((harvest) => chosen.includes(harvest.id));
  const form = useSave(() => onSave(starts.map((harvest) => ({ assignmentId: harvest.id, expectedVersion: harvest.version }))));
  const notReady = [...active, ...starts].filter((harvest) => gapsAfterStart(harvest).length > 0);

  return <FormDialog {...dialog} form={form}>
    {active.length > 0 && <p>Already active: {active.map(productName).join(", ")}.</p>}
    {waiting.length > 0 && <fieldset className="grid gap-3" disabled={form.busy}>
      <legend className="mb-2 font-bold">Start these products too</legend>
      {waiting.map((harvest) => <label key={harvest.id} className="field-checkbox">
        <input type="checkbox" checked={chosen.includes(harvest.id)} onChange={(event) => { const { checked } = event.target; setChosen((current) => checked ? [...current, harvest.id] : current.filter((id) => id !== harvest.id)); }} />
        <span><strong>{productName(harvest)}</strong> <span className="muted">{SEASON_STATUS_LABELS[harvest.status]}{harvest.pauseReason ? `: ${harvest.pauseReason}` : ""}</span></span>
      </label>)}
      <p className="muted text-sm">A product you leave out keeps its status.{enforced ? "" : ` ${SALE_DATES_WARNING}`}</p>
    </fieldset>}
    {notReady.length > 0 && <AdminNotice tone="warning"><strong>Customers cannot order these yet:</strong><ul className="mt-2 list-disc pl-5">{notReady.map((harvest) => <li key={harvest.id}>{productName(harvest)}: {gapsAfterStart(harvest).map((gap) => SALE_GAP_REASONS[gap]).join(", ")}</li>)}</ul></AdminNotice>}
  </FormDialog>;
}
