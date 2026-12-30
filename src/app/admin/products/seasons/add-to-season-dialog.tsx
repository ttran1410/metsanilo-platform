"use client";

import { useState } from "react";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { useAdminListData } from "../../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";
import { noFreeDay, wholeSeason } from "../../ui/calendar-limits";
import { ChangeSeasonDaysDialog, Check, FormDialog, HarvestFields, harvestPayload, newHarvest, useDialogForm, wrongHarvest, type SeasonChange } from "../../seasons/season-dialogs";
import { harvestLimits, NO_DAYS, SALE_DATES_WARNING, seasonDates, sendSeasonCommand, withFittingDays, type HeldDays, type SeasonListItem } from "../../seasons/season-model";

const TITLE = "Add to a season";

type Props = { productId: string; berry: string; /** The days its other harvests hold. */ others: HeldDays[]; enforced: boolean; onAdded: (season: string) => void; /** The season itself changed on the way. */ onSeasonSaved: () => void; onClose: () => void };

/** Adds one product to a season that already exists. */
export function AddToSeasonDialog({ memberSeasonIds, ...props }: Props & { memberSeasonIds: string[] }) {
  const { data: seasons, failure, retry } = useAdminListData<SeasonListItem[]>("/api/admin/seasons", "product-season-options", "Seasons");
  const options = seasons?.filter((season) => !season.archivedAt && !memberSeasonIds.includes(season.id)) ?? [];
  if (options.length) return <AddToSeasonForm {...props} options={options} />;

  return <AdminDialog title={TITLE} onClose={props.onClose} onSubmit={props.onClose} actions={seasons ? <AdminButtonLink kind="main" href="/admin/seasons">Open Seasons</AdminButtonLink> : undefined}>
    {failure ? <AdminNote kind="blocking-error" title="Seasons did not load." text={formatAdminQueryError(failure, "Seasons did not load")} action={<AdminButton size="small" onClick={retry}>Try again</AdminButton>} />
      : !seasons ? <p role="status">Loading the seasons</p> : <p>There is no season to add it to. Create one in Seasons first, then add this product.</p>}
  </AdminDialog>;
}

function AddToSeasonForm({ productId, berry, others, options, enforced, onAdded, onSeasonSaved, onClose }: Props & { options: SeasonListItem[] }) {
  const [seasonId, setSeasonId] = useState(options[0].id);
  /** Seasons whose days changed from here. */
  const [changed, setChanged] = useState<Record<string, SeasonChange["season"]>>({});
  const seasons = options.map((option) => ({ ...option, ...changed[option.id] }));
  const season = seasons.find(({ id }) => id === seasonId)!;
  const limitsIn = (parent: SeasonChange["season"]) => harvestLimits({ season: parent, berry, others });
  const limits = limitsIn(season);
  const full = noFreeDay(limits);
  const [values, setValues] = useState(() => newHarvest(wholeSeason(limits)));
  const [startNow, setStartNow] = useState(false);
  const [changing, setChanging] = useState(false);
  const form = useDialogForm(() => wrongHarvest(values, limits), async () => {
    await sendSeasonCommand(`/${encodeURIComponent(season.id)}/products`, "POST", { items: [{ productId, ...harvestPayload({ ...values, status: startNow && season.status === "ACTIVE" ? "ACTIVE" : "UPCOMING" }) }] });
    onAdded(season.nameEn);
  });
  function chooseSeason(id: string) {
    const next = seasons.find((option) => option.id === id);
    if (!next) return;
    setSeasonId(id);
    // Days from another season are never valid here, so start from this season's own.
    setValues((current) => ({ ...current, ...(wholeSeason(limitsIn(next)) ?? NO_DAYS) }));
    form.typed("startDate", "endDate");
  }
  function seasonSaved({ season: saved }: SeasonChange) {
    setChanging(false);
    setChanged((current) => ({ ...current, [season.id]: saved }));
    setValues((current) => withFittingDays(current, limitsIn(saved)));
    form.typed("startDate", "endDate");
    onSeasonSaved();
  }

  return <>
    <FormDialog title={TITLE} description={enforced ? "Its harvest days decide when customers can order it." : SALE_DATES_WARNING} onClose={onClose} submitLabel="Add to season" form={form} blocked={full !== null}>
      <AdminField label="Season">{(control) => <AdminSelect {...control} value={season.id} onChange={(event) => chooseSeason(event.target.value)}>{seasons.map((option) => <option key={option.id} value={option.id}>{option.nameEn}, {seasonDates(option)}</option>)}</AdminSelect>}</AdminField>
      {full && <AdminNote kind="blocking-warning" title={`${berry} cannot join ${season.nameEn} now.`} text={full} />}
      {/* Another season starts from its own month. */}
      <HarvestFields key={season.id} values={values} limits={limits} errors={form.errors} onChange={(change, names) => { setValues((current) => ({ ...current, ...change })); form.typed(...names); }} onSeasonDays={() => setChanging(true)} />
      {season.status === "ACTIVE" && <Check checked={startNow} onChange={setStartNow}>Start it at once</Check>}
    </FormDialog>
    {changing && <ChangeSeasonDaysDialog seasonId={season.id} enforced={enforced} onClose={() => setChanging(false)} onSaved={seasonSaved} />}
  </>;
}
