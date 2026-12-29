"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminEmptyState, AdminLoadingState } from "../../presentation";
import { loadAdminQuery } from "../../shared/admin-query-result";
import { AssignmentFields, ErrorActionNotice, Field, FormDialog, SeasonDialog, toAssignmentPayload, useSave, type AssignmentValues } from "../../seasons/season-forms";
import { formatRange, SALE_DATES_WARNING, bilingualName, sendSeasonCommand, type SeasonListItem } from "../../seasons/season-model";

const TITLE = "Add to season";

/** Adds one product to a season that already exists; the season itself is created and changed in Seasons. */
export function AddToSeasonDialog({ productId, memberSeasonIds, enforced, onAdded, onClose }: { productId: string; memberSeasonIds: string[]; enforced: boolean; onAdded: (seasonLabel: string) => void; onClose: () => void }) {
  const [seasons, setSeasons] = useState<SeasonListItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadAdminQuery<SeasonListItem[]>({
      path: "/api/admin/seasons",
      scope: "product-season-options",
      fallbackMessage: "Could not load seasons",
      signal: controller.signal,
      readData: (data) => Array.isArray(data) ? data as SeasonListItem[] : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: setSeasons,
      onError: setLoadError,
    });
    return () => controller.abort();
  }, [request]);

  const retryLoad = useCallback(() => { setLoadError(""); setRequest((current) => current + 1); }, []);
  const options = seasons?.filter((season) => !season.archivedAt && !memberSeasonIds.includes(season.id)) ?? [];
  if (options.length) return <AddToSeasonForm productId={productId} options={options} enforced={enforced} onAdded={onAdded} onClose={onClose} />;

  return <SeasonDialog title={TITLE} onClose={onClose}>
    <div className="mt-4 grid gap-4">
      {loadError ? <ErrorActionNotice message={loadError} actionLabel="Try again" onAction={retryLoad} />
        : !seasons ? <AdminLoadingState label="Loading seasons…" />
          : <AdminEmptyState title="No season to add it to" description="Create the season in Seasons first, then add this product." />}
      <div className="admin-dialog-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>{seasons && <Link className="btn" href="/admin/seasons">Open Seasons</Link>}</div>
    </div>
  </SeasonDialog>;
}

function AddToSeasonForm({ productId, options, enforced, onAdded, onClose }: { productId: string; options: SeasonListItem[]; enforced: boolean; onAdded: (seasonLabel: string) => void; onClose: () => void }) {
  const [season, setSeason] = useState(options[0]);
  const [values, setValues] = useState<AssignmentValues>({ startDate: season.startDate, endDate: season.endDate, status: "UPCOMING", targetLitres: "", notes: "" });
  const form = useSave(async () => {
    await sendSeasonCommand(`/${season.id}/products`, "POST", { items: [{ productId, ...toAssignmentPayload(values) }] });
    onAdded(bilingualName(season));
  });

  function chooseSeason(seasonId: string) {
    const next = options.find((option) => option.id === seasonId);
    if (!next) return;
    setSeason(next);
    // Dates from another season are never valid here, so start from this season's own.
    setValues((current) => ({ ...current, startDate: next.startDate, endDate: next.endDate }));
  }

  return <FormDialog title={TITLE} description={enforced ? "Harvest dates decide when this product sells." : SALE_DATES_WARNING} onClose={onClose} submitLabel={TITLE} form={form}>
    <Field label="Season" name="season">{(props) => <select {...props} value={season.id} onChange={(event) => chooseSeason(event.target.value)}>{options.map((option) => <option key={option.id} value={option.id}>{bilingualName(option)}, {formatRange(option)}</option>)}</select>}</Field>
    <AssignmentFields isNew values={values} onChange={setValues} errors={form.failure?.fields} seasonRange={formatRange(season)} />
  </FormDialog>;
}
