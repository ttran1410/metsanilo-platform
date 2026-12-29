"use client";

import { useState } from "react";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { useAdminListData } from "../../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";
import { Check, FormDialog, HarvestFields, harvestPayload, newHarvest, useDialogForm, wrongHarvest } from "../../seasons/season-dialogs";
import { SALE_DATES_WARNING, seasonDates, sendSeasonCommand, type SeasonListItem } from "../../seasons/season-model";

const TITLE = "Add to a season";

/** Adds one product to a season that already exists; the season itself is created and changed in Seasons. */
export function AddToSeasonDialog({ productId, memberSeasonIds, enforced, onAdded, onClose }: { productId: string; memberSeasonIds: string[]; enforced: boolean; onAdded: (season: string) => void; onClose: () => void }) {
  const { data: seasons, failure, retry } = useAdminListData<SeasonListItem[]>("/api/admin/seasons", "product-season-options", "Seasons");
  const options = seasons?.filter((season) => !season.archivedAt && !memberSeasonIds.includes(season.id)) ?? [];
  if (options.length) return <AddToSeasonForm productId={productId} options={options} enforced={enforced} onAdded={onAdded} onClose={onClose} />;

  return <AdminDialog title={TITLE} onClose={onClose} onSubmit={onClose} actions={seasons ? <AdminButtonLink kind="main" href="/admin/seasons">Open Seasons</AdminButtonLink> : undefined}>
    {failure ? <AdminNote kind="blocking-error" title="Seasons did not load." text={formatAdminQueryError(failure, "Seasons did not load")} action={<AdminButton size="small" onClick={retry}>Try again</AdminButton>} />
      : !seasons ? <p role="status">Loading the seasons</p> : <p>There is no season to add it to. Create one in Seasons first, then add this product.</p>}
  </AdminDialog>;
}

function AddToSeasonForm({ productId, options, enforced, onAdded, onClose }: { productId: string; options: SeasonListItem[]; enforced: boolean; onAdded: (season: string) => void; onClose: () => void }) {
  const [season, setSeason] = useState(options[0]);
  const [values, setValues] = useState(() => newHarvest(season));
  const [startNow, setStartNow] = useState(false);
  const form = useDialogForm(() => wrongHarvest(values), async () => {
    await sendSeasonCommand(`/${encodeURIComponent(season.id)}/products`, "POST", { items: [{ productId, ...harvestPayload({ ...values, status: startNow && season.status === "ACTIVE" ? "ACTIVE" : "UPCOMING" }) }] });
    onAdded(season.nameEn);
  });
  function chooseSeason(id: string) {
    const next = options.find((option) => option.id === id);
    if (!next) return;
    setSeason(next);
    // Days from another season are never valid here, so start from this season's own.
    setValues((current) => ({ ...current, startDate: next.startDate, endDate: next.endDate }));
    form.typed("startDate", "endDate");
  }

  return <FormDialog title={TITLE} description={enforced ? "Its harvest days decide when customers can order it." : SALE_DATES_WARNING} onClose={onClose} submitLabel="Add to season" form={form}>
    <AdminField label="Season">{(control) => <AdminSelect {...control} value={season.id} onChange={(event) => chooseSeason(event.target.value)}>{options.map((option) => <option key={option.id} value={option.id}>{option.nameEn}, {seasonDates(option)}</option>)}</AdminSelect>}</AdminField>
    <HarvestFields values={values} errors={form.errors} seasonRange={season} onChange={(change) => { setValues((current) => ({ ...current, ...change })); form.typed(...Object.keys(change), ...("target" in change ? ["targetVolumeMl"] : [])); }} />
    {season.status === "ACTIVE" && <Check checked={startNow} onChange={setStartNow}>Start it at once</Check>}
  </FormDialog>;
}
