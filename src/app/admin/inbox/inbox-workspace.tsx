"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowLeft, Check, Clock, FileQuestion, Inbox, Lock, RotateCcw, TriangleAlert, User } from "lucide-react";
import { INBOX_VIEWS } from "@/domain/inbox/inbox-values";
import { saveInboxDraft } from "@/lib/browser-storage";
import { languageText } from "../customers/customer-presentation";
import type { FormProduct } from "../orders/form/order-form-model";
import { orderMoment } from "../orders/list/order-presentation";
import { useAdminListAddress } from "../shared/use-admin-list";
import { AdminButton, AdminIconButton } from "../ui/admin-controls";
import { AdminList, AdminListFailure, AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AddDialog, WriteDialog } from "../waiting-list/waiting-dialogs";
import { changeLink, changePlace, placeFailure, type AskedVia, type Place } from "../waiting-list/waiting-list-requests";
import { firstName } from "../waiting-list/waiting-presentation";
import type { Attempts } from "./composer";
import { Conversation } from "./conversation";
import { ConversationOrders, LinkOrderDialog } from "./conversation-orders";
import { CustomerPanel } from "./customer-panel";
import { ConversationRow, EMPTY, knownCustomer, shownName, VIEW_LABELS, type Me } from "./inbox-presentation";
import { blockVisitor, changeConversation, codeOf, inboxFailure, linkOrder, markConversation, stopWatching, unlinkOrder, watchToday, type Change, type ConversationDetail, type InboxFailure } from "./inbox-requests";
import { LaterDialog } from "./later-dialog";
import { BlockDialog, DeleteConversationDialog } from "./problem-dialogs";
import { inboxListQuery, INBOX_ADDRESS } from "./url-state";
import { useInbox } from "./use-inbox";
import { WaitingCard } from "./waiting-card";
import { WatchLine } from "./watch-line";
import "../customers/customers.css";
import "./inbox.css";

const focusRow = (id: string) => ([...document.querySelectorAll<HTMLElement>(".ui-list-rows [data-row]")].find((row) => row.dataset.row === id) ?? document.querySelector<HTMLElement>(".ui-list-rows :is([data-row], h2)"))?.focus();

/** The inbox: who waits, the conversation, and the customer beside it (#1203). */
export function InboxWorkspace({ me, canCreateOrders = false, products = [] }: { me: Me; canCreateOrders?: boolean; /** For "Add to waiting list". */ products?: FormProduct[] }) {
  const [address, change] = useAdminListAddress(INBOX_ADDRESS);
  const phone = usePhone();
  const openId = address.open;
  const inbox = useInbox(inboxListQuery(address), openId);
  const { conversation, reload } = inbox;
  const detail = conversation?.detail;
  const covering = !!openId && address.filters.customer === "1";
  const [busy, setBusy] = useState<string | null>(null);
  const [later, setLater] = useState<ConversationDetail | null>(null);
  /** Which conversation, so a dialog never moves to the next one. */
  const [problem, setProblem] = useState<{ id: string; step: "block" | "delete" } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ id: string; place: Place; otherDay: boolean } | null>(null);
  const [failure, setFailure] = useState<(InboxFailure & { id: string }) | null>(null);
  const attempts = useRef<Attempts>(new Map());
  const openedByKey = useRef(false);
  const customerPushed = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // A deleted conversation can never get its reply.
  const gone = conversation === null;
  useEffect(() => { if (gone) saveInboxDraft(me.id, openId, ""); }, [gone, me.id, openId]);

  const close = useCallback(() => change({ open: "", filters: { customer: "" }, page: address.page }), [address.page, change]);
  /** A step of its own, so Back returns to the conversation. */
  function openCustomer() {
    const params = new URLSearchParams(window.location.search);
    params.set("customer", "1");
    customerPushed.current = true;
    window.history.pushState(null, "", `${window.location.pathname}?${params}`);
  }
  const closeCustomer = useCallback(() => {
    if (customerPushed.current) { customerPushed.current = false; window.history.back(); return; }
    change({ filters: { customer: "" }, open: openId, page: address.page });
  }, [address.page, change, openId]);

  const escapeRef = useRef<() => void>(() => undefined);
  useEffect(() => { escapeRef.current = covering ? closeCustomer : close; }, [close, closeCustomer, covering]);
  useEffect(() => {
    if (!openId) return;
    const onEscape = (event: KeyboardEvent) => {
      // A dialog, menu or field that is open takes the key first.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[aria-modal=true], [role=menu]") || (event.target as Element).closest?.("input, textarea, select")) return;
      escapeRef.current();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [openId]);

  const act = async (id: string, step: string, title: string, run: () => Promise<unknown>, readFailure: (error: unknown, title: string) => InboxFailure = inboxFailure) => {
    if (busy) return false;
    setBusy(step);
    setFailure(null);
    try { await run(); return true; }
    catch (error) { setFailure({ ...readFailure(error, title), id }); return false; }
    finally { setBusy(null); reload(); }
  };

  /** Undo reverses the change that was saved. When somebody changed the conversation since, it changes nothing and says so. */
  const undo = async (target: { id: string; version: number }, back: Change) => {
    try { await changeConversation(target, back); showAdminToast("Undone"); setFailure(null); }
    catch (error) { setFailure({ ...inboxFailure(error, "Not undone."), id: target.id, ...(codeOf(error) === "STALE_VERSION" && { text: "Somebody changed this conversation meanwhile, so it stays as it is now." }) }); }
    finally { reload(); }
  };
  /** Close and Later take the conversation away, so the next one can be opened. */
  async function putAway(target: ConversationDetail, change: Extract<Change, { action: "close" | "snooze" }>, done: string, title: string) {
    let version = 0;
    if (!await act(target.id, change.action, title, async () => { version = (await changeConversation(target, change)).version; })) return false;
    const stillLater = target.snoozedUntil && Date.parse(target.snoozedUntil) > Date.now();
    showAdminToast(done, { label: "Undo", onClick: () => void undo({ id: target.id, version }, stillLater ? { action: "snooze", until: target.snoozedUntil! } : { action: "reopen" }) });
    if (new URLSearchParams(window.location.search).get("open") === target.id) close();
    return true;
  }
  /** The link is made again, by ID, so Undo needs nothing that could have changed. */
  async function unlink(id: string, order: { id: string; publicReference: string }) {
    if (!await act(id, "unlink", "Not unlinked.", () => unlinkOrder(id, order.id))) return;
    showAdminToast(`${order.publicReference} is no longer linked.`, { label: "Undo", onClick: () => void linkOrder(id, { orderId: order.id }).then(() => { showAdminToast("Undone"); setFailure(null); }, (error) => setFailure({ ...inboxFailure(error, "Not undone."), id })).finally(reload) });
  }
  /** Whether a place in line is this person's (#1207). Undo takes back the person's own answer. */
  async function answerPlace(id: string, place: Place, action: "LINK" | "REFUSE_LINK" | "UNLINK") {
    let saved: Place | undefined;
    if (!await act(id, action, action === "UNLINK" ? "Not unlinked." : "Not saved.", async () => { saved = await changeLink(place, action, action === "UNLINK" ? undefined : id); }, placeFailure)) return;
    if (action === "LINK") { showAdminToast("Linked."); return; }
    showAdminToast(action === "UNLINK" ? "No longer linked." : "Not linked.", { label: "Undo", onClick: () => void changeLink(saved!, "UNDO_LINK").then(() => { showAdminToast("Undone"); setFailure(null); }, (error) => setFailure({ ...placeFailure(error, "Not undone."), id })).finally(reload) });
  }
  /** The text message or WhatsApp opened from here. Undo as in the waiting list: never for somebody who was contacted before. */
  async function askedBy({ id, place, otherDay }: NonNullable<typeof writing>, via: AskedVia) {
    let saved: Place | undefined;
    if (!await act(id, "asked", "Not saved as asked.", async () => { saved = await changePlace(place, "ASKED", { via, otherDay }); }, placeFailure)) return;
    showAdminToast(`Saved: ${firstName(place.name)} was asked`, place.askedAt || place.noAnswerAt ? undefined : { label: "Undo", onClick: () => void changePlace(saved!, "KEEP_WAITING").then(() => { showAdminToast("Undone"); setFailure(null); }, (error) => setFailure({ ...placeFailure(error, "Not undone."), id })).finally(reload) });
  }
  async function markUnread(target: ConversationDetail) {
    // Closed first: an open conversation would count as seen again.
    close();
    if (await act(target.id, "unread", "Not marked as unread.", () => markConversation(target.id, { unread: true }))) showAdminToast("Marked as unread");
  }
  const watcher = inbox.latest?.watcher ?? null;
  const watch = (stop: boolean) => act("", "watch", "Not saved.", async () => {
    try { await (stop ? stopWatching() : watchToday(watcher?.userId ?? null)); }
    // The line says who watches after the refresh.
    catch (error) { if (codeOf(error) === "WATCH_CHANGED") showAdminToast("Somebody else was first. Look who watches today."); else throw error; }
  });

  if (inbox.forbidden) return <main><AdminListState icon={<Lock aria-hidden="true" />} title="You can no longer open Inbox" text="Your rights have changed. Ask an admin if you need this page."><AdminButton kind="main" onClick={inbox.retry}>Try again</AdminButton></AdminListState></main>;

  const { list, latest, canReply, canManage } = inbox;
  const summary = latest?.summary;
  const row = list?.items.find(({ id }) => id === openId);
  const name = detail ?? row ? shownName((detail ?? row)!.name) : gone ? "Conversation" : "Loading…";
  const note = failure && <AdminNote kind="partial-failure" title={failure.title} text={failure.text} supportId={failure.supportId} onClose={() => setFailure(null)} />;
  const failureHere = failure?.id === openId ? note : null;
  const steps = detail && canReply && !detail.blocked;
  // The saved language may be another person's.
  const saved = detail && knownCustomer(detail)?.language;
  const language = saved ? languageText(saved) : "";
  const about = detail && [detail.snoozedUntil ? `Until ${orderMoment(detail.snoozedUntil)}, website chat` : "Website chat", language && `in ${language}`, detail.assignee && `with ${detail.assignee.id === me.id ? "you" : detail.assignee.name}`, detail.status === "CLOSED" && "closed"].filter(Boolean).join(", ");

  const reopen = detail && (() => void act(detail.id, "reopen", "Not opened again.", () => changeConversation(detail, { action: "reopen" })));

  let body: ReactNode;
  if (detail) body = <Conversation key={detail.id} open={conversation!} me={me} visible={inbox.visible && !(phone && covering)} attempts={attempts} failure={covering ? null : failureHere} onReload={reload} />;
  else if (gone) body = <AdminListState icon={<FileQuestion aria-hidden="true" />} title="This conversation is gone" text="It was deleted, or its messages are too old to keep."><AdminButton onClick={close}>Back to the list</AdminButton></AdminListState>;
  else if (inbox.failure) body = <AdminListFailure many="the messages" failure={inbox.failure} onRetry={inbox.retry} />;
  else body = <div className="ui-inbox-loading" aria-hidden="true">{[46, 60, 38].map((width) => <i key={width} className="ui-list-shape" style={{ width: `${width}%` }} />)}</div>;

  return (
    <main className="contents">
      <div className="ui-inbox" data-open={openId ? "" : undefined} onClickCapture={(event) => { openedByKey.current = event.detail === 0; }}>
        <AdminList
          one="conversation"
          many="conversations"
          rowsOnly
          fixedPageSize
          views={INBOX_VIEWS.map((id) => ({ id, label: VIEW_LABELS[id], count: summary?.[id] }))}
          view={address.view}
          search={{ label: "Name, phone or words", value: address.q }}
          rows={list?.items ?? null}
          total={list?.total ?? 0}
          page={list?.page ?? address.page}
          pageSize={address.pageSize}
          failure={list ? null : inbox.failure}
          onRetry={inbox.retry}
          onChange={({ view, q, page, open = "" }) => change({ ...(view !== undefined && { view }), ...(q !== undefined && { q }), page: page ?? (open ? address.page : 1), open, filters: { customer: "" } })}
          rowId={({ id }) => id}
          columns={[]}
          phoneRow={(item) => <ConversationRow row={item} me={me} now={now} />}
          empty={EMPTY[address.view]}
          notice={<>
            {latest && <WatchLine watcher={watcher} me={me} canReply={canReply} busy={busy === "watch"} onWatch={() => void watch(false)} onStop={() => void watch(true)} />}
            {!failureHere && note}
            {list && inbox.failure && inbox.failure.status !== 0 && <div className="ui-note ui-note-needs" role="status"><Clock aria-hidden="true" /><p>New messages did not load. The page keeps trying.</p></div>}
          </>}
          openId={openId}
          preview={openId
            ? <ConversationPane key={openId} id={openId} name={name} about={about} phone={phone} lost={inbox.lost} openedByKey={openedByKey} onClose={close}
              tools={<>
                {detail && <AdminIconButton className="ui-inbox-person" kind={phone ? "quiet" : "second"} label="Show the customer" icon={<User aria-hidden="true" />} aria-expanded={covering} onClick={openCustomer} />}
                {steps && detail.status !== "CLOSED" && <>
                  {!phone && <AdminIconButton label="Set for later" icon={<Clock aria-hidden="true" />} onClick={() => setLater(detail)} />}
                  {phone ? <AdminIconButton kind="quiet" label="Close the conversation" icon={<Check aria-hidden="true" />} onClick={() => void putAway(detail, { action: "close" }, `Closed: ${name}`, "Not closed.")} />
                    : <AdminButton icon={<Check aria-hidden="true" />} saving={busy === "close"} onClick={() => void putAway(detail, { action: "close" }, `Closed: ${name}`, "Not closed.")}>Close</AdminButton>}
                </>}
                {steps && detail.status !== "OPEN" && (phone && detail.status === "SNOOZED" ? null : <AdminButton icon={<RotateCcw aria-hidden="true" />} saving={busy === "reopen"} onClick={reopen}>{detail.status === "CLOSED" ? "Open again" : "Bring back now"}</AdminButton>)}
              </>}
              customer={detail && <CustomerPanel detail={detail} me={me} canReply={canReply && !detail.blocked} phone={phone} covering={covering} busy={busy} onReload={reload} failure={covering && failureHere} onFailure={(problem) => setFailure(problem && { ...problem, id: detail.id })} onClose={closeCustomer}
                orders={detail.linkedOrders && <ConversationOrders detail={detail} canCreate={canCreateOrders && !!steps} {...(steps && { onLink: () => setLinking(detail.id), onUnlink: (order) => void unlink(detail.id, order) })} />}
                waiting={detail.waiting && <WaitingCard detail={detail} waiting={detail.waiting} busy={busy} canCreateOrders={canCreateOrders} {...(steps && detail.waiting.canChange && {
                  onWrite: (place) => setWriting({ id: detail.id, place, otherDay: false }), onOffer: (place) => setWriting({ id: detail.id, place, otherDay: true }),
                  onLink: (place) => void answerPlace(detail.id, place, "LINK"), onRefuse: (place) => void answerPlace(detail.id, place, "REFUSE_LINK"), onUnlink: (place) => void answerPlace(detail.id, place, "UNLINK"),
                  ...(products.length > 0 && { onAdd: () => setAdding(detail.id) }),
                })} />}
                onTake={() => void act(detail.id, "assign", "Not taken.", () => changeConversation(detail, { action: "assign", userId: me.id }))}
                onGive={(userId) => void act(detail.id, "assign", "Not given.", () => changeConversation(detail, { action: "assign", userId }))}
                onUnread={() => void markUnread(detail)}
                onLater={phone && steps && detail.status !== "CLOSED" ? () => setLater(detail) : undefined}
                onBringBack={phone && steps && detail.status === "SNOOZED" ? reopen : undefined}
                {...(canManage && {
                  onBlock: () => {
                    if (!detail.contact.blocked) { setProblem({ id: detail.id, step: "block" }); return; }
                    void act(detail.id, "unblock", "Not unblocked.", () => blockVisitor(detail.contact, false)).then((done) => { if (done) showAdminToast("This visitor can write again."); });
                  },
                  onDelete: () => setProblem({ id: detail.id, step: "delete" }),
                })} />}
            >{body}</ConversationPane>
            : !phone && <div className="ui-inbox-none"><AdminListState icon={<Inbox aria-hidden="true" />} title="Choose a conversation" text="It opens here." /></div>}
        />
      </div>
      {detail && canManage && problem?.id === detail.id && (problem.step === "block"
        ? <BlockDialog detail={detail} onClose={() => setProblem(null)} onFailed={reload} onDone={() => { setProblem(null); showAdminToast("Blocked. New messages from this browser are refused."); reload(); }} />
        : <DeleteConversationDialog detail={detail} onClose={() => setProblem(null)} onFailed={reload} onDone={() => {
          setProblem(null);
          saveInboxDraft(me.id, detail.id, "");
          customerPushed.current = false;
          close();
          showAdminToast("The conversation is deleted.");
          reload();
        }} />)}
      {linking && linking === detail?.id && <LinkOrderDialog conversationId={linking} onClose={() => setLinking(null)} onLinked={() => { setLinking(null); reload(); }} />}
      {detail && adding === detail.id && <AddDialog products={products} from={{ conversationId: detail.id, name: detail.contact.name ?? knownCustomer(detail)?.name, phone: detail.contact.phone ?? knownCustomer(detail)?.phone, language: knownCustomer(detail)?.language }} onClose={() => setAdding(null)}
        onAdded={(added) => { setAdding(null); showAdminToast(`${firstName(added.name)} is on the waiting list`); reload(); }} />}
      {detail && writing?.id === detail.id && <WriteDialog place={writing.place} otherDay={writing.otherDay} inInbox chat={((detail.waiting?.places as Place[] | undefined)?.find(({ id }) => id === writing.place.id) ?? writing.place).conversation?.linked} onClose={() => setWriting(null)} onFailed={reload}
        onAsked={() => { setWriting(null); setFailure(null); showAdminToast(`Sent. ${firstName(writing.place.name)} is marked as asked.`); reload(); }}
        onSent={(via) => { setWriting(null); void askedBy(writing, via); }} />}
      {later && <LaterDialog name={shownName(later.name)} busy={busy === "snooze"} onClose={() => setLater(null)} onChoose={(until) => {
        void putAway(later, { action: "snooze", until: until.toISOString() }, `${shownName(later.name)} comes back ${orderMoment(until.toISOString())}`, "Not set for later.").finally(() => setLater(null));
      }} />}
    </main>
  );
}

/** The open conversation beside the list, or the whole page on a phone. Opened with the keyboard, or on a phone, it takes the focus; closed, it gives it back to the row. */
function ConversationPane({ id, name, about, phone, lost, openedByKey, tools, customer, onClose, children }: { id: string; name: string; about?: string; phone: boolean; /** The open conversation covers the page's own bar on a phone. */ lost: boolean; openedByKey: RefObject<boolean>; tools: ReactNode; customer?: ReactNode; onClose: () => void; children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Turning a phone or tablet must not take the focus out of the writing box.
    if ((phone || openedByKey.current) && !document.activeElement?.closest(".ui-inbox-open")) title.current?.focus({ preventScroll: true });
  }, [openedByKey, phone]);
  useEffect(() => () => { setTimeout(() => { if (document.activeElement === document.body && !new URLSearchParams(window.location.search).get("open")) focusRow(id); }, 0); }, [id]);
  return <div className="ui-inbox-open">
    <section className="ui-inbox-conversation" aria-label={`Conversation with ${name}`}>
      <header>
        {phone && <AdminIconButton kind="quiet" label="Back to the list" icon={<ArrowLeft aria-hidden="true" />} onClick={onClose} />}
        <div><h2 ref={title} tabIndex={-1}>{name}</h2>{about && !phone && <p>{about}</p>}</div>
        {tools}
      </header>
      {phone && lost && <div className="ui-connection-bar" role="status"><TriangleAlert aria-hidden="true" /><p><strong>No connection.</strong> New messages are not shown.</p></div>}
      {children}
    </section>
    {customer}
  </div>;
}
