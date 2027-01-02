"use client";

import { useState } from "react";
import { CircleAlert, CircleCheck, CircleX, Clock, Copy, FileQuestion, Users, type LucideIcon } from "lucide-react";
import type { TripAnswer } from "@/domain/picking-trip-values";
import { tripTime } from "@/domain/picking-trip-values";
import { formatAdminQueryError } from "../../shared/admin-query-result";
import { adminRequest, AdminRequestError } from "../../shared/admin-response";
import { useAdminListData } from "../../shared/use-admin-list";
import { AdminBadge, AdminButton } from "../../ui/admin-controls";
import { AdminListState, usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast, useAdminCopy } from "../../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { AdminConfirmDialog } from "../../ui/primitives";
import { Figures } from "../../seasons/season-parts";
import { loadedOf, toFormFailure } from "../../seasons/season-model";
import { orderLitres } from "../../orders/list/order-presentation";
import { litresWords, TripPurchaseDialog } from "../purchase-dialogs";
import { ChangeTripDialog, TripPricesDialog } from "./trip-dialogs";
import { boughtMl, countAnswers, groupTexts, hasLitres, isClosed, isPast, sendTripCommand, takesLitres, tripDay, tripDetailPath, tripEuros, tripState, type TripAccess, type TripDetail, type TripPerson, type TripState } from "./trip-model";

/** One trip: its facts, who is coming, and what staff may do with it (#1189). */

const ANSWERS: Record<TripAnswer | "NONE", { label: string; tone: "good" | "needs" | "neutral"; Icon: LucideIcon }> = {
  COMING: { label: "Coming", tone: "good", Icon: CircleCheck },
  NOT_COMING: { label: "Can't come", tone: "neutral", Icon: CircleX },
  ASKED_AGAIN: { label: "Asked again", tone: "needs", Icon: Clock },
  NONE: { label: "No answer", tone: "needs", Icon: Clock },
};

export function AnswerBadge({ answer }: { answer: TripAnswer | null }) {
  const { label, tone, Icon } = ANSWERS[answer ?? "NONE"];
  return <AdminBadge tone={tone} icon={<Icon aria-hidden="true" />}>{label}</AdminBadge>;
}

/** 3 of 6, Full, Cancelled or Past: the same in the list and over the trip. */
export function TripStateBadge({ state, coming, places, long = false }: { state: TripState; coming: number; places: number; long?: boolean }) {
  if (state === "FULL") return <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Full</AdminBadge>;
  if (state === "CANCELLED") return <AdminBadge tone="neutral" icon={<CircleX aria-hidden="true" />}>Cancelled</AdminBadge>;
  if (state === "PAST") return <AdminBadge tone="neutral" icon={<Clock aria-hidden="true" />}>Past</AdminBadge>;
  return <AdminBadge tone="neutral" icon={<Users aria-hidden="true" />}>{coming} of {places}{long ? " coming" : ""}</AdminBadge>;
}

type Dialog = { kind: "change" | "prices"; trip: TripDetail } | { kind: "litres"; trip: TripDetail; person: TripPerson } | { kind: "cancel" };
type Failure = { title: string; text: string; full?: boolean };

export function TripPanel({ tripId, access, onChanged, onOpen }: { tripId: string; access: TripAccess; /** The list shows the places too. */ onChanged: () => void; onOpen: (id: string) => void }) {
  const detail = useAdminListData<TripDetail>(tripDetailPath(tripId), "picking-trip-detail", "The trip");
  if (detail.data) return <LoadedTrip trip={detail.data} access={access} reload={() => { detail.reload(); onChanged(); }} />;
  if (!detail.failure) return <section className="ui-season-panel"><div className="ui-season-loading" role="status"><span className="sr-only">Loading the trip</span><i /><i /><i /></div></section>;
  const missing = detail.failure.code === "NOT_FOUND";
  return <section className="ui-season-panel"><AdminListState tone={missing ? undefined : "blocked"} icon={missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={missing ? "This trip does not exist" : "The trip did not load"} text={missing ? "It may be in another shop, or the link is wrong." : formatAdminQueryError(detail.failure, "The trip did not load")}>
    {missing ? <AdminButton onClick={() => onOpen("")}>Other trips</AdminButton> : <AdminButton kind="main" onClick={detail.retry}>Try again</AdminButton>}
  </AdminListState></section>;
}

function LoadedTrip({ trip, access: { canManage, canAnswer, canPay }, reload }: { trip: TripDetail; access: TripAccess; reload: () => void }) {
  const phone = usePhone();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { copy: copyText, note: notCopied } = useAdminCopy();
  const path = `/${encodeURIComponent(trip.id)}`;
  const { coming, askedAgain, notComing } = countAnswers(trip.people);
  const state = tripState({ ...trip, coming, askedAgain }, trip.today);
  const closed = isClosed(trip, trip.today);
  const editable = canManage && !closed;
  const name = `${trip.berry}, ${tripDay(trip.businessDate, !phone)}`;
  const close = () => setDialog(null);
  const succeed = (text: string) => { setFailure(null); close(); showAdminToast(text); reload(); };
  const askedText = (asked: number) => asked > 0 ? `. ${asked === 1 ? "1 person is" : `${asked} people are`} asked again` : "";

  async function loadLatest() {
    const latest = await adminRequest<TripDetail>(`/api/admin/picking-trips${path}`);
    const next = ((): Dialog | null => {
      if (!dialog || dialog.kind === "cancel") return null;
      if (dialog.kind !== "litres") return isClosed(latest, latest.today) ? null : { ...dialog, trip: latest };
      // Somebody else can have written these litres meanwhile.
      const person = latest.people.find(({ pickerId }) => pickerId === dialog.person.pickerId);
      return person && !person.litres && takesLitres(latest, latest.today) ? { ...dialog, trip: latest, person } : null;
    })();
    setDialog(next);
    showAdminToast(next ? "The latest version is loaded. Check it, then save again." : "The latest version is loaded.");
    reload();
  }

  async function answer(person: TripPerson, said: "COMING" | "NOT_COMING") {
    if (busy) return;
    setBusy(person.pickerId);
    setFailure(null);
    try {
      await sendTripCommand(`${path}/answers/${encodeURIComponent(person.pickerId)}`, "PUT", { answer: said, expectedVersion: trip.version });
      showAdminToast(said === "COMING" ? `${person.name} is coming` : `${person.name} can't come`);
    } catch (error) {
      const code = error instanceof AdminRequestError ? error.code : undefined;
      setFailure(code === "TRIP_FULL" ? { title: "This trip is full.", text: "Add a place first, then write the answer.", full: true }
        : { title: "Not saved.", text: code === "STALE_VERSION" ? "This trip changed. Look at it again, then write the answer." : toFormFailure(error, "this trip").message });
    } finally {
      setBusy(null);
      reload();
    }
  }

  const change: ActionMenuItem = { id: "change", label: "Change the trip", onClick: () => setDialog({ kind: "change", trip }) };
  const prices: ActionMenuItem = { id: "prices", label: "Change the prices", onClick: () => setDialog({ kind: "prices", trip }) };
  const cancel: ActionMenuItem = { id: "cancel", label: "Cancel the trip", danger: true, onClick: () => setDialog({ kind: "cancel" }) };
  const copy = () => copyText(groupTexts(trip), "The text was not copied. Try again.", () => showAdminToast("Text copied, in Finnish and English"));
  const copyButton = editable && <AdminButton size={phone ? "large" : "medium"} icon={<Copy aria-hidden="true" />} onClick={copy}>Copy a text for the group</AdminButton>;

  const bought = boughtMl(trip);
  const locked = hasLitres(trip);
  const canRecord = (person: TripPerson) => canAnswer && !person.litres && takesLitres(trip, trip.today);
  const record = (person: TripPerson) => setDialog({ kind: "litres", trip, person });
  const answersOf = (person: TripPerson): ActionMenuItem[] => !canAnswer || closed ? [] : [
    ...(person.inTeam && person.answer !== "COMING" ? [{ id: "yes", label: "Said yes by phone", onClick: () => void answer(person, "COMING") }] : []),
    // Somebody out of the team can only give their place back.
    ...(person.answer !== "NOT_COMING" && (person.inTeam || person.answer) ? [{ id: "no", label: "Said no by phone", onClick: () => void answer(person, "NOT_COMING") }] : []),
  ];
  // Somebody who did not say yes can still turn up with berries.
  const menuOf = (person: TripPerson): ActionMenuItem[] => [
    ...(canRecord(person) && person.answer !== "COMING" ? [{ id: "litres", label: "Record litres", onClick: () => record(person) }] : []),
    ...answersOf(person),
  ];
  const usualDiffers = trip.usual.cleanCents !== null && (trip.usual.cleanCents !== trip.cleanCents || trip.usual.needsCleaningCents !== trip.needsCleaningCents);

  return <section className="ui-season-panel" aria-labelledby="trip-name">
    <header>
      <div><h2 id="trip-name" tabIndex={-1}>{name}</h2><TripStateBadge state={state} coming={coming} places={trip.places} long /></div>
      {(editable || (!phone && copyButton)) && <div role="group" aria-label="Trip actions">
        {!phone && copyButton}
        {editable && <AdminRowActionMenu compact="header" label={`More actions for ${name}`} items={locked ? [change] : [change, prices, cancel]} />}
      </div>}
    </header>
    {!phone && notCopied}
    {failure && (failure.full
      ? <AdminNote kind="blocking-warning" title={failure.title} text={failure.text} action={editable && <AdminButton size="small" onClick={() => { setFailure(null); setDialog({ kind: "change", trip }); }}>Change the trip</AdminButton>} />
      : <AdminNote kind="partial-failure" title={failure.title} text={failure.text} onClose={() => setFailure(null)} />)}
    {trip.status === "CANCELLED" && <AdminNote kind="blocking-warning" title="This trip is cancelled." text="Nobody can say yes to it, and it cannot change. The answers stay for history." />}
    {trip.status !== "CANCELLED" && isPast(trip, trip.today) && <AdminNote kind="blocking-warning" title="This trip has passed." text={`Its answers can no longer change.${canAnswer ? " You can still record litres." : ""}`} />}
    {editable && locked && <AdminNote kind="information" id={`trip-locked-${trip.id}`} text="Litres are recorded on this trip, so its day, time, place and prices cannot change. A wrong record is cancelled in To pay." />}

    <section className="ui-season-card ui-season-progress" aria-labelledby="trip-facts">
      <h3 id="trip-facts">The trip</h3>
      <Figures label="The trip" rows={[
        ["Time", tripTime(trip)],
        ["Meeting place", trip.meetingPlace],
        ["Clean, per litre", tripEuros(trip.cleanCents)],
        ["Needs cleaning, per litre", trip.needsCleaningCents === null ? "Not bought" : tripEuros(trip.needsCleaningCents)],
      ]} />
      {usualDiffers && <p className="ui-season-quiet">Changed for this trip. Usually {tripEuros(trip.usual.cleanCents!)}{trip.usual.needsCleaningCents === null ? ", clean only" : ` and ${tripEuros(trip.usual.needsCleaningCents)}`}.</p>}
    </section>
    {phone && copyButton}
    {phone && notCopied}

    <section className="ui-season-card ui-trip-people" aria-labelledby="trip-people">
      <h3 id="trip-people" tabIndex={-1}>Pickers</h3>
      {trip.people.length + trip.deletedSellers.length === 0
        ? <p className="ui-season-quiet">Nobody is in the team yet. Add people to the team in Pickers.</p>
        : <ul aria-label="Pickers and their answers">
          {!phone && <li className="ui-trip-people-head" aria-hidden="true"><span>Picker</span><span>Answer</span><span>{bought > 0 && "Bought"}</span></li>}
          {trip.people.map((person) => {
            const items = menuOf(person);
            return <li key={person.pickerId} aria-busy={busy === person.pickerId || undefined}>
              <span><strong>{person.name}</strong>{!person.inTeam && <small>Not in the team</small>}</span>
              <span><AnswerBadge answer={person.answer} />{/* Asked again belongs to the system, not to the old answer by phone. */}{person.byPhone && (person.answer === "COMING" || person.answer === "NOT_COMING") && <small>by phone</small>}</span>
              <span>{person.litres ? <span className="ui-trip-litres">{litresWords(person.litres)}</span> : canRecord(person) && person.answer === "COMING" && <AdminButton size={phone ? "large" : "small"} aria-label={`Record litres for ${person.name}`} onClick={() => record(person)}>Record litres</AdminButton>}{items.length > 0 && <AdminRowActionMenu compact="row" label={`More actions for ${person.name}`} items={items} />}</span>
            </li>;
          })}
          {trip.deletedSellers.map((litres, index) => <li key={`deleted-${index}`}><span>Deleted picker</span><span /><span><span className="ui-trip-litres">{litresWords(litres)}</span></span></li>)}
        </ul>}
    </section>

    <section className="ui-season-card ui-season-progress" aria-labelledby="trip-so-far">
      <h3 id="trip-so-far">So far</h3>
      <Figures label="Answers so far" rows={[
        ["Coming", `${coming} of ${trip.places}`],
        ...(askedAgain > 0 ? [["Asked again", String(askedAgain)]] as Array<[string, string]> : []),
        ["Can't come", String(notComing)],
        ["Bought", orderLitres(bought)],
      ]} />
    </section>

    {dialog?.kind === "litres" && <TripPurchaseDialog trip={dialog.trip} person={dialog.person} canPay={canPay} onClose={close} onLoadLatest={loadLatest} onSaved={() => {
      setFailure(null);
      close();
      reload();
      window.dispatchEvent(new Event("metsanilo:pickers-updated"));
      // The button that opened the dialog goes away.
      setTimeout(() => document.getElementById("trip-people")?.focus());
    }} />}
    {dialog?.kind === "change" && <ChangeTripDialog trip={dialog.trip} onClose={close} onLoadLatest={loadLatest} onSave={async (input) => {
      const saved = await sendTripCommand<{ askedAgain: number }>(path, "PATCH", { action: "change", ...input, ...loadedOf(dialog.trip) });
      succeed(`Trip saved${askedText(saved.askedAgain)}`);
    }} />}
    {dialog?.kind === "prices" && <TripPricesDialog trip={dialog.trip} onClose={close} onLoadLatest={loadLatest} onSave={async (input) => {
      const saved = await sendTripCommand<{ askedAgain: number }>(path, "PATCH", { action: "prices", ...input, ...loadedOf(dialog.trip) });
      succeed(`Prices saved${askedText(saved.askedAgain)}`);
    }} />}
    {dialog?.kind === "cancel" && <AdminConfirmDialog open title={`Cancel ${trip.berry.toLowerCase()} on ${tripDay(trip.businessDate)}?`} description={`Nobody can say yes to it any more, and it cannot change. This cannot be undone.${coming + askedAgain > 0 ? ` Tell the ${coming + askedAgain === 1 ? "person who holds" : `${coming + askedAgain} people who hold`} a place: the shop sends no message.` : ""}`} confirmLabel="Cancel the trip" cancelLabel="Keep the trip" destructive onCancel={close} onConfirm={async () => {
      try {
        await sendTripCommand(path, "PATCH", { action: "cancel", ...loadedOf(trip) });
        succeed("Trip cancelled");
      } catch (error) {
        const refused = toFormFailure(error, "this trip");
        setFailure({ title: "Not cancelled.", text: refused.stale ? `${refused.changed} The latest version is shown now.` : refused.message });
        close();
        reload();
      }
    }} />}
  </section>;
}
