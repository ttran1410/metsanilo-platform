"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarPlus, Plus } from "lucide-react";
import { permissionLabel } from "@/lib/permissions";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminListFailure, AdminListState, useCurrentInView, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { SeasonFormDialog } from "./season-dialogs";
import { seasonDates, sendSeasonCommand, targetProgress, type SeasonListItem, type SharedSeason } from "./season-model";
import { SeasonPanel, type SeasonAccess } from "./season-panel";
import { SeasonSetupDialog } from "./season-setup";
import { seasonState, StateBadge } from "./season-parts";
import { seasonUrl, type SeasonForm } from "./season-url";
import "./seasons.css";

/** Without a choice: the season of today, else the next one, else the newest. */
function seasonToShow(seasons: SeasonListItem[], today: string) {
  const open = seasons.filter((season) => !season.archivedAt);
  return open.find((season) => season.startDate <= today && today <= season.endDate) ?? open.filter((season) => season.startDate > today).at(-1) ?? open[0] ?? seasons[0];
}

function berryLine({ productCount, pausedCount, archivedAt, progress }: SeasonListItem) {
  return [
    productCount === 0 ? "No berries yet" : `${productCount} ${productCount === 1 ? "berry" : "berries"}${pausedCount > 0 && !archivedAt ? `, ${pausedCount} paused` : ""}`,
    ...(progress && progress.targetCount > 0 ? [targetProgress(progress.fulfilledTowardsTargetMl, progress.targetVolumeMl)] : []),
  ].join(" · ");
}

/** All seasons beside the open one (#954). The address says which one is open. */
export function SeasonsWorkspace({ access, enforced, today }: { access: SeasonAccess; enforced: boolean; today: string }) {
  const { canManage, canLinkOrders } = access;
  const phone = usePhone();
  const address = useSearchParams();
  const chosen = address.get("open") ?? "";
  /** The form a link asked for. It leaves the address at once, so going back or loading again does not open it a second time. */
  const [asked, setAsked] = useState(address.get("form") as SeasonForm | null);
  const list = useAdminListData<SeasonListItem[]>("/api/admin/seasons", "seasons-list", "Seasons");
  // Loaded apart from the list, so a failure only leaves out the number.
  const review = useAdminListData<{ waiting: number }>(canLinkOrders ? "/api/admin/seasons/reconciliation/count" : null, "season-review-count", "The orders to review");
  /** A new season: with seasons in control of sales the guided setup, from a copy or empty, else today's form (#830). */
  const [creating, setCreating] = useState<{ startsWith: "copy" | "empty"; sourceId?: string; berryId?: string } | null>(() => {
    const berryId = address.get("berry") ?? undefined;
    if (!canManage) return null;
    if (asked === "new") return { startsWith: "empty", berryId };
    return enforced && asked === "copy" && chosen ? { startsWith: "copy", sourceId: chosen, berryId } : null;
  });
  const [showsArchived, setShowsArchived] = useState(false);
  const seasons = list.data ?? list.latest;
  const openId = chosen || (seasons && seasonToShow(seasons, today)?.id) || "";
  const archived = seasons?.filter((season) => season.archivedAt) ?? [];
  const listed = seasons?.filter((season) => !season.archivedAt || showsArchived || season.id === openId) ?? [];
  const hidden = archived.filter((season) => season.id !== openId).length;
  const waiting = review.data?.waiting ?? 0;
  const shown = `${openId} ${listed.some((season) => season.id === openId)} ${showsArchived} ${phone}`;
  // A phone scrolls the whole row sideways; a larger screen only the seasons, above the archived button.
  const row = useCurrentInView<HTMLElement>(shown);
  const rows = useCurrentInView<HTMLUListElement>(shown);

  useEffect(() => { if (asked) window.history.replaceState(null, "", chosen ? seasonUrl(chosen) : "/admin/seasons"); }, [asked, chosen]);
  const open = (id: string) => { setAsked(null); window.history.pushState(null, "", id ? seasonUrl(id) : "/admin/seasons"); };
  const follow = (id: string) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (id !== openId) open(id);
  };
  const reviewLink = canLinkOrders && <AdminButtonLink href="/admin/seasons/reconciliation">{waiting > 0 ? `Review ${waiting} ${waiting === 1 ? "order" : "orders"}` : "Review orders"}</AdminButtonLink>;
  const archivedButton = hidden > 0 || showsArchived ? <AdminButton kind="quiet" size="small" aria-pressed={showsArchived} onClick={() => setShowsArchived(!showsArchived)}>{showsArchived ? "Hide archived" : `Show ${hidden} archived`}</AdminButton> : null;

  return <main className="ui-seasons">
    <AdminHeaderActions>
      {!phone && reviewLink}
      {canManage && <AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setCreating({ startsWith: "copy" })}><span>New<span> season</span></span></AdminButton>}
    </AdminHeaderActions>
    {!seasons ? list.failure
      ? <AdminListFailure many="seasons" failure={list.failure} onRetry={list.retry} />
      : <div className="ui-seasons-loading" role="status"><span className="sr-only">Loading the seasons</span><div className="ui-seasons-list" /><div className="ui-season-side"><div className="ui-season-loading"><i /><i /><i /></div></div></div>
      : seasons.length === 0
        ? <AdminListState icon={<CalendarPlus aria-hidden="true" />} title="No seasons yet" text={canManage ? "Give the season a name and its days. Then add the berries you harvest in it." : "Nobody has made a season yet."}>{canManage && <AdminButton kind="main" onClick={() => setCreating({ startsWith: "empty" })}>New season</AdminButton>}</AdminListState>
        : <>
          <nav ref={row} className="ui-seasons-list" aria-label="Seasons">
            <ul ref={rows}>{listed.map((season) => <li key={season.id}><a href={seasonUrl(season.id)} aria-current={season.id === openId || undefined} onClick={follow(season.id)}>
              {phone ? <>{season.nameEn}{season.status !== "UPCOMING" || season.archivedAt ? `, ${seasonState(season, today).label.toLowerCase()}` : ""}</>
                : <><span><strong>{season.nameEn}</strong><small>{seasonDates(season)}</small><small>{berryLine(season)}</small></span><StateBadge state={seasonState(season, today)} /></>}
            </a></li>)}</ul>
            {archivedButton}
          </nav>
          <div className="ui-season-side">
            {list.failure && <AdminNote kind="blocking-error" title="The list of seasons may be out of date." text={formatAdminQueryError(list.failure, "Seasons did not load")} action={<AdminButton size="small" onClick={list.reload}>Try again</AdminButton>} />}
            {!canManage && <AdminNote kind="information" id="seasons-view-only" title="You can look, but not change seasons." text={`Ask an admin for the permission “${permissionLabel("catalog.product.write")}”.`} />}
            <SeasonPanel key={openId} seasonId={openId} access={access} enforced={enforced} today={today} startsWithCopy={!enforced && asked === "copy"} onChanged={list.reload} onOpen={(id) => { list.reload(); open(id); }} />
            {phone && reviewLink}
          </div>
        </>}
    {/* Opens at once, empty while the list is missing; a copy of a named season waits for the list unless it failed. */}
    {creating && enforced && (seasons || !creating.sourceId || list.failure) && <SeasonSetupDialog
      // The list is newest first, so the latest season that is not archived is the first.
      source={!seasons ? null : creating.sourceId ? seasons.find((season) => season.id === creating.sourceId) ?? null : seasons.find((season) => !season.archivedAt) ?? null} startsWith={creating.startsWith} berryId={creating.berryId} canPlanLitres={access.canPlanCapacity} today={today}
      onClose={() => setCreating(null)} onDone={(id, message) => {
        setCreating(null);
        if (message) showAdminToast(message);
        list.reload();
        open(id);
      }} />}
    {creating && !enforced && <SeasonFormDialog title="New season" initial={{ nameFi: "", nameEn: "", startDate: "", endDate: "", notes: "" }} opensOn={today} submitLabel="Create season" onClose={() => setCreating(null)} onSave={async (values) => {
      const season = await sendSeasonCommand<SharedSeason>("", "POST", values);
      setCreating(null);
      showAdminToast(`${season.nameEn} created. Customers see nothing yet.`);
      list.reload();
      open(season.id);
    }} />}
  </main>;
}
