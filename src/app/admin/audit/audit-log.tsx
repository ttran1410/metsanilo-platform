"use client";

import { useState } from "react";
import { Copy, Download, FileQuestion } from "lucide-react";
import type { FormattedAuditItem } from "@/domain/audit";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { formatAdminQueryError } from "../shared/admin-query-result";
import { useAdminListAddress, useAdminListData, useOpenRecord } from "../shared/use-admin-list";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, AdminListPreview, AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { auditDay, auditTime, auditWords, exactMoment } from "./audit-words";
import { AREAS, AUDIT_ADDRESS, auditEntryPath, auditExportPath, auditRequestPath, DEFAULT_RANGE, RANGES } from "./url-state";
import "./audit.css";

type AuditPage = { items: FormattedAuditItem[]; total: number; actors: Array<{ value: string; label: string }> };
const VIEW_LABELS = { all: "Everything", money: "Money", permissions: "Permissions", personal: "Personal data" };
const OPEN_LABELS: Readonly<Record<string, string>> = { order: "Open the order", customer: "Open the customer", user: "Open the user", product: "Open the product", package: "Open the product", availability: "Open the day", season: "Open the season", harvest_season: "Open the harvest", review: "Open the review" };
const RANGE_WORDS: Readonly<Record<string, string>> = { "24h": "in the last 24 hours", [DEFAULT_RANGE]: "in the last 7 days", "30d": "in the last 30 days", all: "at any time" };

export function AuditLog({ canExport, moduleAccess }: { canExport: boolean; moduleAccess: AdminModuleAccess }) {
  const [address, change] = useAdminListAddress(AUDIT_ADDRESS);
  const list = useAdminListData<AuditPage>(auditRequestPath(address), "audit-list", "The audit log");
  const row = list.data?.items.find(({ id }) => id === address.open);
  // A link can name an entry that this page, view or period leaves out.
  const one = useAdminListData<AuditPage>(address.open && list.data && !row ? auditEntryPath(address.open) : null, "audit-entry", "The event");
  const found = one.data?.items.find(({ id }) => id === address.open);
  const missing = one.data !== null && !found;
  const entry = useOpenRecord(row ?? found, address.open, one.failure !== null || missing);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState("");

  const total = list.data?.total ?? 0;
  const exportPath = auditExportPath(address);
  async function download() {
    if (exporting || !total) return;
    setExporting(true);
    setExportFailed("");
    try {
      const response = await fetch(exportPath, { cache: "no-store" });
      if (!response.ok) throw new Error("The export failed");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "audit-log.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      showAdminToast(`${total} ${total === 1 ? "event" : "events"} downloaded`);
    } catch { setExportFailed(exportPath); }
    setExporting(false);
  }

  const actors = list.latest?.actors ?? [];
  const { dateRange, actor, category } = address.filters;
  // The person of an old link may not be among the choices, and must not look like no filter.
  const people = actor && !actors.some(({ value }) => value === actor) ? [...actors, { value: actor, label: actor }] : actors;
  const range = dateRange || DEFAULT_RANGE;
  const wider = range === "all" ? null : range === "30d" ? RANGES[2] : RANGES[1];
  const widen = wider && <AdminButton onClick={() => change({ filters: { ...address.filters, dateRange: wider.value } })}>{wider.label}</AdminButton>;
  const nothing = `Nothing ${[actor && `by ${people.find(({ value }) => value === actor)?.label}`, category && `in ${AREAS.find(({ value }) => value === category)?.label.toLowerCase()}`, address.view !== "all" && `under ${VIEW_LABELS[address.view]}`, address.q.trim() && "with this text", RANGE_WORDS[range]].filter(Boolean).join(" ")}.`;
  const close = () => change({ open: "" });

  return (
    <main className="contents">
      {canExport && <AdminHeaderActions><AdminButton className="ui-header-new" icon={<Download aria-hidden="true" />} disabled={!total} aria-busy={exporting || undefined} onClick={() => void download()}><span>Export</span></AdminButton></AdminHeaderActions>}
      <AdminList
        one="event"
        many="events"
        views={AUDIT_ADDRESS.views.map((id) => ({ id, label: VIEW_LABELS[id] }))}
        view={address.view}
        search={{ label: "Person, order or text", value: address.q }}
        filters={[
          { name: "dateRange", label: "Period", all: "Last 7 days", value: dateRange, options: RANGES },
          { name: "actor", label: "Who", value: actor, options: people },
          { name: "category", label: "Area", value: category, options: AREAS },
        ]}
        rows={list.data?.items ?? null}
        total={total}
        page={address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={change}
        rowId={({ id }) => id}
        columns={[
          { id: "time", label: "Time", width: "13%", cell: (item) => <><span className="ui-audit-time">{orderMoment(item.createdAt)}</span><span className="sr-only">, {item.actionTitle}, {item.targetInfo.label}</span></> },
          { id: "who", label: "Who", width: "18%", cell: (item) => item.actorInfo.name },
          { id: "what", label: "What", width: "25%", cell: (item) => <strong>{item.actionTitle}</strong> },
          { id: "record", label: "Record", width: "21%", cell: (item) => item.targetInfo.label },
          { id: "change", label: "Change", wide: true, cell: (item) => <span className="ui-audit-quiet">{auditWords(item).line}</span> },
        ]}
        phoneGroup={(item) => auditDay(item.createdAt)}
        phoneRow={(item) => { const { line } = auditWords(item); return <span className="ui-audit-phone-row"><strong>{item.actionTitle}</strong><small>{auditTime(item.createdAt)}</small><span>{item.targetInfo.label}{line && `, ${line}`}</span><span>{item.actorInfo.name}</span></span>; }}
        empty={{ title: "No events", text: nothing, action: widen }}
        elsewhere={widen ? { text: nothing, action: widen } : undefined}
        impossible={widen ? undefined : nothing}
        notice={exportFailed === exportPath && <AdminNote kind="partial-failure" title="The file was not downloaded." text="Check your connection and try again." onClose={() => setExportFailed("")} />}
        openId={address.open}
        preview={address.open && (entry
          ? <Entry key={entry.id} entry={entry} canOpen={Boolean(entry.targetInfo.href && canOpenAdminHref(entry.targetInfo.href, moduleAccess))} onClose={close} />
          : (one.failure || missing) && <AdminListPreview id={address.open} title="Event" onClose={close}>
            <AdminListState icon={<FileQuestion aria-hidden="true" />} title={missing ? "This event does not exist" : "The event did not load"} text={one.failure ? formatAdminQueryError(one.failure, "The event did not load") : "The link may be wrong."}>{missing ? <AdminButton onClick={close}>Back to the events</AdminButton> : <AdminButton kind="main" onClick={one.retry}>Try again</AdminButton>}</AdminListState>
          </AdminListPreview>)}
      />
    </main>
  );
}

function Entry({ entry, canOpen, onClose }: { entry: FormattedAuditItem; canOpen: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const { changes, facts, reason } = auditWords(entry);
  const phone = usePhone();
  return (
    <AdminListPreview id={entry.id} title={entry.actionTitle} onClose={onClose} actions={canOpen && <AdminButtonLink href={entry.targetInfo.href!}>{OPEN_LABELS[entry.entityType.toLowerCase()] ?? "Open the record"}</AdminButtonLink>}>
      <dl className="ui-audit-facts">
        <div><dt>Who</dt><dd>{entry.actorInfo.name}{entry.actorInfo.subtitle && <small>{entry.actorInfo.subtitle}</small>}</dd></div>
        <div><dt>When</dt><dd><time dateTime={entry.createdAt}>{exactMoment(entry.createdAt)}</time></dd></div>
        <div><dt>Record</dt><dd><strong>{entry.targetInfo.label}</strong></dd></div>
        {facts.map(({ label, text }, index) => <div key={index}><dt>{label}</dt><dd>{text}</dd></div>)}
        {reason && <div><dt>Reason</dt><dd>{reason}</dd></div>}
      </dl>
      {entry.diff.hidden && <AdminNote kind="blocking-warning" text={entry.diff.summary} />}
      {changes.length > 0 && <section className="ui-audit-section" aria-label="What changed">
        <h3>What changed</h3>
        {phone && changes.length === 1 ? <dl className="ui-audit-one-change" aria-label={changes[0].label}><div><dt>Before</dt><dd>{changes[0].before}</dd></div><div><dt>After</dt><dd>{changes[0].after}</dd></div></dl> : <table className="ui-audit-changes">
          <thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
          <tbody>{changes.map(({ label, before, after }, index) => <tr key={index}><th scope="row">{label}</th><td>{before}</td><td>{after}</td></tr>)}</tbody>
        </table>}
      </section>}
      {!entry.diff.hidden && <details className="ui-audit-stored"><summary>Everything stored</summary><pre tabIndex={0} aria-label="Stored details">{JSON.stringify({ action: entry.action, record: entry.entityId, ...entry.diff.rawPayload }, null, 2)}</pre></details>}
      <div className="ui-audit-copy"><AdminButton kind="quiet" size="small" icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(entry.id).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy support ID"}</AdminButton></div>
    </AdminListPreview>
  );
}
