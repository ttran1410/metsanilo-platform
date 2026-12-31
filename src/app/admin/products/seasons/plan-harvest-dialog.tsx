"use client";

import { useState } from "react";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { useAdminListData } from "../../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminField, AdminSelect } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import { AdminDialog } from "../../ui/primitives";
import { noFreeDay, wholeSeason } from "../../ui/calendar-limits";
import { LitresFields, litresPayload, litresPlan, SoldTwiceNote, wrongLitres, type LegacyReservations } from "../../seasons/harvest-litres";
import { ChangeSeasonDaysDialog, Check, FormDialog, HarvestDaysField, harvestPayload, newHarvest, TargetAndNote, useDialogForm, wrongHarvest, type SeasonChange } from "../../seasons/season-dialogs";
import { harvestLimits, hasEnded, NO_DAYS, SALE_DATES_WARNING, seasonDates, sendSeasonCommand, withFittingDays, type HeldDays, type SeasonListItem } from "../../seasons/season-model";
import { seasonFormUrl } from "../../seasons/season-url";
import type { ProductHarvest } from "./season-query";

type Props = {
  productId: string; berry: string; /** The days its other harvests hold. */ others: HeldDays[]; enforced: boolean; canPlanLitres: boolean; today: string;
  onAdded: (season: string) => void; /** The season itself changed on the way. */ onSeasonSaved: () => void; onClose: () => void;
};

/** Seasons that take a harvest: the running one first, then the next ones, and last those whose days are over. */
function openSeasons(seasons: SeasonListItem[], today: string) {
  const rank = (season: SeasonListItem) => hasEnded(season, today) ? 2 : season.status === "ACTIVE" ? 0 : 1;
  return seasons.filter((season) => !season.archivedAt && season.status !== "COMPLETED").sort((a, b) => rank(a) - rank(b) || a.startDate.localeCompare(b.startDate));
}

const names = (items: string[]) => new Intl.ListFormat("en-GB").format(items);

/** Plans one berry's harvest: in the season that can take it, or the way to one when none can (#1247). */
export function PlanHarvestDialog({ harvests, onEdit, ...props }: Props & { harvests: ProductHarvest[]; onEdit: (harvest: ProductHarvest) => void }) {
  const { berry, onClose } = props;
  const { data: seasons, failure, retry } = useAdminListData<SeasonListItem[]>("/api/admin/seasons", "product-season-options", "Seasons");
  const berryName = berry.toLowerCase();
  const title = `Plan ${/^[aeiou]/.test(berryName) ? "an" : "a"} ${berryName} harvest`;
  if (!seasons) return <AdminDialog title={title} onClose={onClose} onSubmit={onClose}>
    {failure ? <AdminNote kind="blocking-error" title="The seasons did not load." text={formatAdminQueryError(failure, "Seasons did not load")} action={<AdminButton size="small" onClick={retry}>Try again</AdminButton>} /> : <p role="status">Loading the seasons</p>}
  </AdminDialog>;

  const open = openSeasons(seasons, props.today);
  const memberOf = (season: SeasonListItem) => harvests.find((harvest) => harvest.season?.id === season.id);
  const options = open.filter((season) => !memberOf(season));
  if (options.length > 0) return <PlanHarvestForm {...props} title={title} options={options} />;

  if (open.length > 0) {
    const editable = open.map(memberOf).find((harvest) => harvest && !harvest.archivedAt);
    return <AdminDialog title={title} cancelLabel="Close" onClose={onClose} onSubmit={() => editable ? onEdit(editable) : onClose()} actions={editable ? <AdminButton type="submit" kind="main">Edit its days</AdminButton> : <></>}>
      <p>{berry} is already in {names(open.map(({ nameEn }) => nameEn))}. A season has one harvest of each berry. {editable ? "To sell it on more days, change its days." : "That harvest is archived, so its days can no longer change."}</p>
    </AdminDialog>;
  }

  const latest = seasons.toSorted((a, b) => b.startDate.localeCompare(a.startDate))[0];
  // A copy leaves archived harvests behind.
  const comesAlong = latest && memberOf(latest)?.archivedAt === null;
  return <AdminDialog title={title} onClose={onClose} onSubmit={onClose} actions={<>
    <AdminButtonLink kind={latest ? "second" : "main"} href={seasonFormUrl("new", undefined, props.productId)}>Start an empty season</AdminButtonLink>
    {latest && <AdminButtonLink kind="main" href={seasonFormUrl("copy", latest.id, props.productId)}>Copy {latest.nameEn}</AdminButtonLink>}
  </>}>
    <p>A harvest belongs to a season, and there is no season to plan for yet.</p>
    {latest && <p>Copy {latest.nameEn} to next year: its berries and their days come along{comesAlong ? `, ${berryName} too` : props.enforced ? `, and ${berryName} is added for you` : `. Then add ${berryName} there`}.</p>}
  </AdminDialog>;
}

function PlanHarvestForm({ title, productId, berry, others, options, enforced, canPlanLitres, today, onAdded, onSeasonSaved, onClose }: Props & { title: string; options: SeasonListItem[] }) {
  const limitsIn = (parent: SeasonChange["season"]) => harvestLimits({ season: parent, berry, others });
  /** The first with a free day. */
  const [seasonId, setSeasonId] = useState(() => (options.find((option) => !noFreeDay(limitsIn(option))) ?? options[0]).id);
  /** Seasons whose days changed from here. */
  const [changed, setChanged] = useState<Record<string, SeasonChange["season"]>>({});
  const seasons = options.map((option) => ({ ...option, ...changed[option.id] }));
  const season = seasons.find(({ id }) => id === seasonId)!;
  const limits = limitsIn(season);
  const full = noFreeDay(limits);
  const [values, setValues] = useState(() => newHarvest(wholeSeason(limits)));
  /** Follows the litres until staff choose. */
  const [startNow, setStartNow] = useState<boolean | null>(null);
  const [changing, setChanging] = useState(false);
  const owed = useAdminListData<{ id: string; legacyReservations: LegacyReservations }[]>(canPlanLitres ? `/api/admin/seasons/${encodeURIComponent(season.id)}/product-options` : null, "product-legacy-litres", "Orders without a harvest");
  const plan = canPlanLitres ? litresPlan(values, today) : null;
  const starts = season.status === "ACTIVE" && (startNow ?? plan !== null);
  const form = useDialogForm(() => ({ ...wrongHarvest(values, limits), ...(canPlanLitres && wrongLitres(values, today)) }), async () => {
    await sendSeasonCommand(`/${encodeURIComponent(season.id)}/products`, "POST", { items: [{ productId, ...harvestPayload({ ...values, status: starts ? "ACTIVE" : "UPCOMING" }), ...litresPayload(plan) }] });
    onAdded(season.nameEn);
  });
  const change = (next: Partial<typeof values>, fields: readonly string[] = Object.keys(next)) => { setValues((current) => ({ ...current, ...next })); form.typed(...fields); };
  function chooseSeason(id: string) {
    const next = seasons.find((option) => option.id === id);
    if (!next) return;
    setSeasonId(id);
    // Days from another season are never valid here, so start from this season's own.
    change(wholeSeason(limitsIn(next)) ?? NO_DAYS);
  }
  function seasonSaved({ season: saved }: SeasonChange) {
    setChanging(false);
    setChanged((current) => ({ ...current, [season.id]: saved }));
    setValues((current) => withFittingDays(current, limitsIn(saved)));
    form.typed("startDate", "endDate");
    owed.reload();
    onSeasonSaved();
  }

  return <>
    <FormDialog title={title} description={enforced ? undefined : SALE_DATES_WARNING} onClose={onClose} submitLabel="Save harvest" form={form} blocked={full !== null}>
      {seasons.length === 1 ? <p>In <strong>{season.nameEn}</strong>, {seasonDates(season)}</p>
        : <AdminField label="Season">{(control) => <AdminSelect {...control} value={season.id} onChange={(event) => chooseSeason(event.target.value)}>{seasons.map((option) => <option key={option.id} value={option.id}>{option.nameEn}, {seasonDates(option)}</option>)}</AdminSelect>}</AdminField>}
      {full && <AdminNote kind="blocking-warning" title={`${berry} cannot join ${season.nameEn} now.`} text={full} />}
      {/* Another season starts from its own month. */}
      <HarvestDaysField key={season.id} values={values} limits={limits} errors={form.errors} onChange={change} onSeasonDays={() => setChanging(true)} />
      {canPlanLitres && <LitresFields values={values} plan={plan} error={form.errors.litres} onChange={change} />}
      {canPlanLitres && <SoldTwiceNote berry={berry} plan={plan} reservations={owed.data?.find(({ id }) => id === productId)?.legacyReservations ?? []} />}
      {owed.failure && <p className="ui-field-hint">Orders without a harvest did not load, so nothing here says if they already hold litres on these days.</p>}
      <TargetAndNote values={values} errors={form.errors} onChange={change} />
      {season.status === "ACTIVE" && <Check checked={starts} onChange={setStartNow}>Start it at once</Check>}
    </FormDialog>
    {changing && <ChangeSeasonDaysDialog seasonId={season.id} enforced={enforced} onClose={() => setChanging(false)} onSaved={seasonSaved} />}
  </>;
}
