"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminEmptyState, AdminLoadingState, AdminNotice, AdminPageHeader, AdminRecordCard, AdminStatusBadge } from "../presentation";
import { loadAdminQuery } from "../shared/admin-query-result";
import { ErrorActionNotice, SeasonFormDialog } from "./season-forms";
import { formatRange, bilingualName, hasEnded, SEASON_STATUS_LABELS, seasonBadge, sendSeasonCommand, targetProgress, type SeasonListItem, type SharedSeason } from "./season-model";

/** Before the cutover only a pause gates sales (#757), but harvest changes still set the product's sale dates. */
export function SeasonsNotEnforcedNotice() {
  return <AdminNotice tone="warning"><strong>Seasons do not control sales yet.</strong> Pausing a season or harvest stops all new orders for its days, but completing or archiving one does not. Adding, changing, completing, archiving or removing one product&apos;s harvest can still move the dates it sells on and close days outside them.</AdminNotice>;
}

const TABS = ["ALL", "UPCOMING", "ACTIVE", "PAUSED", "COMPLETED", "ARCHIVED"] as const;
const tabLabel = (tab: (typeof TABS)[number]) => tab === "ALL" ? "All" : SEASON_STATUS_LABELS[tab];

/** Fulfilled litres against the targets, as on the season page (#790). */
function progressLine({ progress, productCount }: SeasonListItem) {
  if (!progress || !productCount) return null;
  if (!progress.targetCount) return "No targets yet";
  return `Target progress: ${targetProgress(progress.fulfilledTowardsTargetMl, progress.targetVolumeMl)}${progress.targetCount < productCount ? ` · ${progress.targetCount} of ${productCount} products ${progress.targetCount === 1 ? "has" : "have"} a target` : ""}`;
}

export function SeasonsWorkspace({ canManage, canLinkOrders, enforced, today }: { canManage: boolean; canLinkOrders: boolean; enforced: boolean; today: string }) {
  const router = useRouter();
  const requested = useSearchParams().get("status");
  const tab = TABS.find((candidate) => candidate === requested) ?? "ALL";
  const [seasons, setSeasons] = useState<SeasonListItem[] | null>(null);
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  const [creating, setCreating] = useState(false);
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadAdminQuery<SeasonListItem[]>({
      path: "/api/admin/seasons",
      scope: "seasons-list",
      fallbackMessage: "Could not load seasons",
      signal: controller.signal,
      readData: (data) => Array.isArray(data) ? data as SeasonListItem[] : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => { setSeasons(data); setError(""); },
      onError: setError,
    });
    return () => controller.abort();
  }, [request]);

  // Loaded apart from the list, so a failure only leaves out the number.
  useEffect(() => {
    if (!canLinkOrders) return;
    const controller = new AbortController();
    void loadAdminQuery<{ waiting: number }>({
      path: "/api/admin/seasons/reconciliation/count",
      scope: "season-review-count",
      fallbackMessage: "Could not count the orders to review",
      signal: controller.signal,
      readData: (data) => data ? data as { waiting: number } : null,
      isCurrentRequest: () => !controller.signal.aborted,
      onSuccess: (data) => setWaiting(data.waiting),
      onError: () => setWaiting(0),
    });
    return () => controller.abort();
  }, [canLinkOrders]);

  const retry = useCallback(() => { setError(""); setRequest((current) => current + 1); }, []);

  // An archived season keeps its last status, but shows only under Archived.
  const visible = seasons?.filter((season) => season.archivedAt ? tab === "ARCHIVED" : tab === "ALL" || season.status === tab) ?? [];
  return <main className="shell admin-seasons pb-10">
    <AdminPageHeader eyebrow="Catalog" title="Seasons" description="Shop-wide seasons and the harvest dates of each berry in them." actions={(canManage || canLinkOrders) && <>{canLinkOrders && <Link className="btn btn-secondary" href="/admin/seasons/reconciliation">Review orders{waiting > 0 && ` (${waiting})`}</Link>}{canManage && <button type="button" className="btn" onClick={() => setCreating(true)}>New season</button>}</>} />
    <div className="mt-5 grid gap-4">
      {!enforced && <SeasonsNotEnforcedNotice />}
      {error && <ErrorActionNotice message={error} actionLabel="Try again" onAction={retry} />}
      {!seasons && !error && <AdminLoadingState label="Loading seasons…" />}
      {seasons && seasons.length > 0 && <nav className="admin-report-tabs" aria-label="Season status">{TABS.map((item) => <Link key={item} href={item === "ALL" ? "/admin/seasons" : `/admin/seasons?status=${item}`} aria-current={item === tab ? "page" : undefined} className={item === tab ? "is-active" : undefined}>{tabLabel(item)}</Link>)}</nav>}
      {seasons && !visible.length && <AdminEmptyState title={!seasons.length ? "No seasons yet" : tab === "ALL" ? "No open seasons" : `No ${tabLabel(tab).toLowerCase()} seasons`} description={canManage && tab === "ALL" ? "Create a season, then add the berries you harvest in it." : undefined} />}
      {visible.length > 0 && <ul className="grid gap-3" aria-label="Seasons">{visible.map((season) => <li key={season.id}><AdminRecordCard className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-bold"><Link className="underline" href={`/admin/seasons/${season.id}`}>{bilingualName(season)}</Link></h2>
          <p className="muted text-sm">{formatRange(season)} · {season.productCount} {season.productCount === 1 ? "product" : "products"}{season.productCount > 0 && !season.archivedAt && `: ${season.activeCount} active, ${season.pausedCount} paused`}</p>
          {progressLine(season) && <p className="text-sm">{progressLine(season)}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <AdminStatusBadge {...seasonBadge(season, today)} />
          {canManage && hasEnded(season, today) && <Link className="btn btn-secondary" href={`/admin/seasons/${season.id}?complete=1`} aria-label={`Complete season: ${bilingualName(season)}`}>Complete season</Link>}
        </div>
      </AdminRecordCard></li>)}</ul>}
    </div>
    {creating && <SeasonFormDialog title="New season" description="A new season starts as upcoming. Add products to it next." initial={{ nameFi: "", nameEn: "", startDate: "", endDate: "", notes: "" }} submitLabel="Create season" onClose={() => setCreating(false)} onSave={async (values) => {
      const season = await sendSeasonCommand<SharedSeason>("", "POST", values);
      router.push(`/admin/seasons/${season.id}`);
    }} />}
  </main>;
}
