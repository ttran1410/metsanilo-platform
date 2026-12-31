"use client";

import { useState, type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarPlus, Plus } from "lucide-react";
import type { PickerPrice } from "@/domain/picker-prices";
import { tripTime } from "@/domain/picking-trip-values";
import { permissionLabel } from "@/lib/permissions";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { AdminRequestError } from "../../shared/admin-response";
import { useAdminListData } from "../../shared/use-admin-list";
import { AdminButton, AdminProductName } from "../../ui/admin-controls";
import { AdminHeaderActions } from "../../ui/admin-header-actions";
import { AdminListFailure, AdminListState, useCurrentInView, usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminConfirmDialog } from "../../ui/primitives";
import { NewTripDialog } from "./trip-dialogs";
import { isPast, sendTripCommand, TRIP_LIST_PATH, tripDay, tripState, tripUrl, type TripAccess, type TripList, type TripListItem } from "./trip-model";
import { TripPanel, TripStateBadge } from "./trip-panel";
import "../../seasons/seasons.css";
import "./trips.css";

/** Without a choice: the next planned trip, else the next one, else the latest. */
function tripToShow(trips: TripListItem[], today: string) {
  const coming = trips.filter((trip) => !isPast(trip, today));
  return coming.find((trip) => trip.status === "PLANNED") ?? coming[0] ?? trips.at(-1);
}

/** All trips beside the open one, as Seasons (#1189). The address says which one is open. */
export function TripsWorkspace({ access }: { access: TripAccess }) {
  const { canManage, canAnswer } = access;
  const phone = usePhone();
  const address = useSearchParams();
  const chosen = address.get("open") ?? "";
  const list = useAdminListData<TripList>(TRIP_LIST_PATH, "picking-trips-list", "Trips");
  const [creating, setCreating] = useState(false);
  // Loaded for a new trip only, so a failure leaves the list working.
  const berries = useAdminListData<PickerPrice[]>(creating ? "/api/admin/picker-prices" : null, "picker-prices", "The berries");
  const [showsPast, setShowsPast] = useState(false);
  const trips = list.data?.items ?? list.latest?.items;
  const today = list.data?.today ?? list.latest?.today ?? "";
  const openId = chosen || (trips && tripToShow(trips, today)?.id) || "";
  const past = trips?.filter((trip) => isPast(trip, today)) ?? [];
  const listed = trips?.filter((trip) => !isPast(trip, today) || showsPast || trip.id === openId) ?? [];
  const hidden = past.filter((trip) => trip.id !== openId).length;
  const shown = `${openId} ${listed.length} ${showsPast} ${phone}`;
  const row = useCurrentInView<HTMLElement>(shown);
  const rows = useCurrentInView<HTMLUListElement>(shown);

  const open = (id: string) => window.history.pushState(null, "", tripUrl(id));
  const follow = (id: string) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (id !== openId) open(id);
  };
  const pastButton = hidden > 0 || showsPast ? <AdminButton kind="quiet" size="small" aria-pressed={showsPast} onClick={() => setShowsPast(!showsPast)}>{showsPast ? "Hide past trips" : `Show ${hidden} past`}</AdminButton> : null;
  // The list is oldest first, so the latest trip is the last.
  const latestPlace = trips?.at(-1)?.meetingPlace ?? "";

  return <main className="ui-seasons ui-trips">
    {canManage && <AdminHeaderActions><AdminButton kind="main" className="ui-header-new" icon={<Plus aria-hidden="true" />} onClick={() => setCreating(true)}><span>New<span> trip</span></span></AdminButton></AdminHeaderActions>}
    {!trips ? list.failure
      ? <AdminListFailure many="trips" failure={list.failure} onRetry={list.retry} />
      : <div className="ui-seasons-loading" role="status"><span className="sr-only">Loading the trips</span><div className="ui-seasons-list" /><div className="ui-season-side"><div className="ui-season-loading"><i /><i /><i /></div></div></div>
      : trips.length === 0
        ? <AdminListState icon={<CalendarPlus aria-hidden="true" />} title="No trips yet" text={canManage ? "Choose a berry, a day and a meeting place. The usual prices are filled in." : "Nobody has planned a trip yet."}>{canManage && <AdminButton kind="main" onClick={() => setCreating(true)}>New trip</AdminButton>}</AdminListState>
        : <>
          <nav ref={row} className="ui-seasons-list" aria-label="Trips">
            <ul ref={rows}>{listed.map((trip) => <li key={trip.id}><a href={tripUrl(trip.id)} aria-current={trip.id === openId || undefined} onClick={follow(trip.id)}>
              {phone ? <>{tripDay(trip.businessDate)}, {trip.berry.toLowerCase()}{trip.status === "CANCELLED" ? ", cancelled" : ""}</>
                : <><span><strong>{tripDay(trip.businessDate)}, {tripTime(trip)}</strong><small><AdminProductName color={trip.color}>{trip.berry}</AdminProductName></small></span><TripStateBadge state={tripState(trip, today)} coming={trip.coming} places={trip.places} /></>}
            </a></li>)}</ul>
            {pastButton}
          </nav>
          <div className="ui-season-side">
            {list.failure && <AdminNote kind="blocking-error" title="The list of trips may be out of date." text={formatAdminQueryError(list.failure, "Trips did not load")} action={<AdminButton size="small" onClick={list.reload}>Try again</AdminButton>} />}
            {!canManage && <AdminNote kind="information" id="trips-view-only" title="You can look, but not change trips." text={canAnswer ? `You can write a yes or no that somebody says on the phone, and record litres. To change trips, ask an admin for “${permissionLabel("pickers.manage")}”.` : `Ask an admin for the permission “${permissionLabel("pickers.manage")}”.`} />}
            <TripPanel key={openId} tripId={openId} access={access} onChanged={list.reload} onOpen={open} />
          </div>
        </>}
    {creating && (berries.data
      ? berries.data.length === 0
        ? <CannotStart title="No berries in use" text="A trip needs a berry. Add a berry or bring one back in Products." onClose={() => setCreating(false)} />
        : <NewTripDialog berries={berries.data} meetingPlace={latestPlace} today={today} onClose={() => setCreating(false)} onSave={async (input) => {
          const made = await sendTripCommand<{ id: string }>("", "POST", input).catch((error: unknown) => {
            // An earlier try was saved with other details: the list shows it, and the form says to find it there.
            if (error instanceof AdminRequestError && error.code === "IDEMPOTENCY_CONFLICT") list.reload();
            throw error;
          });
          setCreating(false);
          showAdminToast(`Trip on ${tripDay(input.businessDate)} created`);
          list.reload();
          open(made.id);
        }} />
      : berries.failure && <CannotStart title="The berries did not load" text={formatAdminQueryError(berries.failure, "The berries did not load")} onRetry={berries.retry} onClose={() => setCreating(false)} />)}
  </main>;
}

/** Before the form: why a new trip cannot start. */
function CannotStart({ title, text, onRetry, onClose }: { title: string; text: string; onRetry?: () => void; onClose: () => void }) {
  return <AdminConfirmDialog open title={title} description={text} confirmLabel="Try again" cancelLabel="Close" blocked={!onRetry} onCancel={onClose} onConfirm={() => onRetry?.()} />;
}
