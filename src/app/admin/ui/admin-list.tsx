"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { formatStorefrontDate } from "@/lib/format";
import { ArrowDown, ArrowLeft, ArrowUp, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, Filter, Inbox, Search, SearchX, SlidersHorizontal, X } from "lucide-react";
import type { AdminQueryFailure } from "../shared/admin-query-result";
import { DayInput } from "../shared/day-input";
import { ADMIN_PAGE_SIZES } from "../shared/use-admin-list";
import { AdminButton, AdminField, AdminIconButton, AdminSelect, type FieldControl } from "./admin-controls";
import { AdminCopySupportId } from "./admin-messages";
import { useAdminDialogFocus } from "./primitives";
import "./admin-list.css";

/** One list for every module (#943). Rules: docs/design/admin-redesign/rules.md#lists. The address and the rows come from shared/use-admin-list.ts. */

const PHONE = "(max-width: 639px)";
function subscribeToPhone(listener: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
export const usePhone = () => useSyncExternalStore(subscribeToPhone, () => window.matchMedia(PHONE).matches, () => false);

/** For choices that scroll by themselves: shows the current one whenever `key` changes, and moves up or down only when it is not in view. Only the choices may move, and `scrollIntoView` could move the page too. */
export function useCurrentInView<Row extends HTMLElement>(key: string) {
  const ref = useRef<Row>(null);
  useEffect(() => {
    const show = () => {
      const row = ref.current;
      const current = row?.querySelector("[aria-current]")?.getBoundingClientRect();
      if (!row || !current) return;
      const { left, width, top, bottom, height } = row.getBoundingClientRect();
      row.scrollLeft += current.left + current.width / 2 - (left + width / 2);
      if (current.top < top || current.bottom > bottom) row.scrollTop += current.top + current.height / 2 - (top + height / 2);
    };
    show();
    // The font can arrive later and make every choice wider. Whoever scrolled meanwhile stays there.
    if (document.fonts?.status !== "loading") return;
    const shownAt = ref.current?.scrollLeft;
    let stale = false;
    void document.fonts.ready.then(() => { if (!stale && ref.current?.scrollLeft === shownAt) show(); });
    return () => { stale = true; };
  }, [key]);
  return ref;
}

export type AdminListColumn<Row> = { id: string; label: string; /** Share of the table's width, such as "22%", or pixels. */ width?: string; /** Left out when the rows get less than 740 px, such as beside the preview on a small screen; `"tight"`: only in a window from 1,100 px, below 690 px of rows. */ wide?: boolean | "tight"; align?: "right"; /** The field the server sorts by. Its heading becomes a button. */ sort?: string; cell: (row: Row) => ReactNode };
export type AdminListFilter<Name extends string = string> = {
  name: Name;
  label: string;
  value: string;
  /** Leave out for a date field. */
  options?: Array<{ value: string; label: string }>;
  /** Several choices at once, as checkboxes in groups (#1167). `value` holds the chosen ones with commas between. */
  groups?: Array<{ label: string; options: Array<{ value: string; label: string }> }>;
  /** The choice that filters nothing, when the label alone does not say it, such as "Any day". */
  all?: string;
  /** What the view itself starts with, such as today. It is not a filter somebody chose, and clearing goes back to it. */
  initial?: string;
  /** Behind the More button, for filters people seldom need. */
  more?: boolean;
  /** Shown under the field in the panel. */
  error?: string;
};
const chosenOptions = ({ value, groups = [] }: Pick<AdminListFilter, "value" | "groups">) => { const chosen = value.split(","); return groups.flatMap(({ options }) => options).filter((option) => chosen.includes(option.value)); };
const isUsed = ({ value, initial = "" }: AdminListFilter) => value !== initial;

const rowButtons = () => [...document.querySelectorAll<HTMLElement>(".ui-list-rows [data-row]")];
/** The place of the row that holds this element, such as its checkbox; -1 outside the rows. */
const placeOf = (element: Element) => { const row = element.closest("tr, li"); return row ? rowButtons().findIndex((button) => row.contains(button)) : -1; };
/** Where the open row is, or was before it left the list. */
const OpenPlace = createContext<RefObject<number>>({ current: 0 });
/** The row last opened with the keyboard, until its preview has taken the focus. */
const OpenedByKey = createContext<RefObject<string>>({ current: "" });
/** The row, else the one now in its place, else the title that says why there are none. */
function focusRow(id: string, place = 0) {
  const rows = rowButtons();
  (rows.find((row) => row.dataset.row === id) ?? rows[Math.min(place, rows.length - 1)] ?? document.querySelector<HTMLElement>(".ui-list-rows h2"))?.focus();
}

type AdminListProps<Row, View extends string, Filter extends string> = {
  /** What the rows are, in lower case: "review" and "reviews". */
  one: string;
  many: string;
  views: Array<{ id: View; label: string; count?: number }>;
  view: View;
  /** Leave out when the server cannot search these rows. */
  search?: { label: string; value: string; /** 160 unless the server takes less. */ maxLength?: number };
  filters?: Array<AdminListFilter<Filter>>;
  /** Null while the first answer for this address is on its way. */
  rows: Row[] | null;
  total: number;
  page: number;
  pageSize: number;
  /** The server decides how many rows a page has. */
  fixedPageSize?: boolean;
  failure: AdminQueryFailure | null;
  /** The first column names the row and opens it. */
  columns: Array<AdminListColumn<Row>>;
  rowId: (row: Row) => string;
  /** Two lines on a phone: the name, then what and how. */
  phoneRow: (row: Row) => ReactNode;
  /** Puts a heading above the first row of each group on a phone, such as its day. The rows must come in that order. */
  phoneGroup?: (row: Row) => string;
  /** The page a tap opens on a phone, for a module whose page does more than the preview. */
  phoneHref?: (row: Row) => string;
  /** The field the rows are sorted by, with "-" in front for the last first. */
  sort?: string;
  /** What the rows of every page add up to, after their number, such as "101 € to pay". */
  sum?: ReactNode;
  /** Why the view has no rows when nothing is searched or filtered. */
  empty: { title: string; text: string; action?: ReactNode; /** Empty because the work is finished. */ done?: boolean };
  /** Why these filters can never match, instead of naming them. */
  impossible?: string;
  /** Where else the search has results. */
  elsewhere?: { text: string; action: ReactNode };
  notice?: ReactNode;
  /** The record in the preview, and the `AdminListPreview` that shows it. */
  openId: string;
  preview?: ReactNode;
  /** A row opens another page at once, so it has no preview. Its columns explain themselves: only screen readers hear their names. */
  leadsAway?: boolean;
  /** The rows of a phone at every width, for a narrow list beside what it opens, such as the inbox (#1203). */
  rowsOnly?: boolean;
  /** Leave out when the person may not change rows. Phones never show it. */
  selection?: { ids: ReadonlySet<string>; onChange: (ids: Set<string>) => void; label: (row: Row) => string; /** A choice in the row itself selects it, so there are no checkboxes. */ inRow?: boolean; actions: ReactNode };
  onChange: (update: { view?: View; q?: string; filters?: Record<Filter, string>; sort?: string; page?: number; pageSize?: number; open?: string }) => void;
  onRetry: () => void;
};

export function AdminList<Row, View extends string, Filter extends string>(props: AdminListProps<Row, View, Filter>) {
  const { one, many, views, view, search, filters = [], rows, rowId, total, page, pageSize, fixedPageSize, failure, sum, empty, impossible, elsewhere, notice, openId, preview, selection, onChange, onRetry } = props;
  const phone = usePhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const used = filters.filter(isUsed);
  const behindMore = filters.filter((filter) => filter.more);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filterValues = (value: (filter: AdminListFilter<Filter>) => string) => Object.fromEntries(filters.map((filter) => [filter.name, value(filter)])) as Record<Filter, string>;
  const setFilter = (name: string, value: string) => onChange({ filters: filterValues((filter) => filter.name === name ? value : filter.value) });
  const clear = () => onChange({ q: "", filters: filterValues((filter) => filter.initial ?? "") });

  // The last row of the last page was removed, or an old link names a page that is gone.
  const gone = rows?.length === 0 && total > 0 && page > pages;
  // The browser drops the focus when its row leaves the list, or the selection bar goes. React sends no blur for a removed element, so its place is still known.
  const focusedPlace = useRef(-1);
  useEffect(() => { if (rows && !gone && focusedPlace.current >= 0 && document.activeElement === document.body) focusRow("", focusedPlace.current); }, [rows, gone, selection?.ids]);
  const openPlace = useRef(0);
  const openedByKeyRef = useRef("");
  useEffect(() => {
    const place = openId && rows ? rows.findIndex((row) => rowId(row) === openId) : -1;
    if (place >= 0) openPlace.current = place;
  }, [openId, rowId, rows]);
  const changeRef = useRef(onChange);
  useEffect(() => { changeRef.current = onChange; }, [onChange]);
  const openRef = useRef(openId);
  useEffect(() => { openRef.current = openId; }, [openId]);
  // Nobody asked for another page, so the open record stays open.
  useEffect(() => { if (gone) changeRef.current({ page: pages, open: openRef.current }); }, [gone, pages]);

  const viewsRef = useCurrentInView<HTMLDivElement>(`${view} ${views.some(({ count }) => count !== undefined)} ${phone}`);

  return (
    <div className="ui-list">
      <section className="ui-list-main" aria-label={many}>
        <div ref={viewsRef} className="ui-list-views" role="group" aria-label="Views">
          {views.map(({ id, label, count }) => <button key={id} type="button" aria-current={id === view || undefined} onClick={() => onChange({ view: id })}>{label}{count !== undefined && <span>{count}</span>}</button>)}
        </div>
        <div className="ui-list-tools">
          {search && <ListSearch {...search} onSearch={(q) => onChange({ q })} />}
          {phone
            ? filters.length > 0 && <AdminIconButton className="ui-list-filter-button" label={used.length ? `Filter, ${used.length} in use` : "Filter"} icon={<><SlidersHorizontal aria-hidden="true" />{used.length > 0 && <b aria-hidden="true">{used.length}</b>}</>} onClick={() => setFiltersOpen(true)} />
            : <>
              {filters.filter((filter) => !filter.more).map((filter) => <InlineFilter key={filter.name} filter={filter} onFilter={setFilter} />)}
              {behindMore.length > 0 && <button type="button" className="ui-list-filter ui-list-more" data-used={behindMore.some(isUsed) ? "" : undefined} onClick={() => setFiltersOpen(true)}><Filter aria-hidden="true" />More{behindMore.some(isUsed) && <span>{behindMore.filter(isUsed).length}<span className="sr-only"> in use</span></span>}</button>}
            </>}
        </div>
        {notice && <div className="ui-list-notice">{notice}</div>}
        <div className="ui-list-rows" aria-busy={(!rows && !failure) || undefined} onFocus={(event) => { focusedPlace.current = placeOf(event.target); }} onBlur={() => { focusedPlace.current = -1; }}>
          {failure ? <AdminListFailure many={many} failure={failure} onRetry={onRetry} />
            : rows?.length === 0 && !gone ? search?.value || used.length > 0
              ? <AdminListState icon={<SearchX aria-hidden="true" />} title={search?.value ? `No ${one} matches “${search.value}”` : `No ${one} matches`} text={impossible ?? elsewhere?.text ?? `You are looking at ${[views.find(({ id }) => id === view)?.label, ...used.map(({ label, value, all, options, groups }) => groups ? chosenOptions({ value, groups }).map((option) => option.label.toLowerCase()).join(" or ") : options?.find((option) => option.value === value)?.label ?? (value ? `${label.toLowerCase()} ${options ? value : formatStorefrontDate(value, "en")}` : all?.toLowerCase()))].filter(Boolean).join(", ") || `all ${many}`} only.`}>{elsewhere?.action}<AdminButton kind={elsewhere ? "second" : "main"} onClick={clear}>Clear filters</AdminButton></AdminListState>
              : <AdminListState icon={empty.done ? <CheckCheck aria-hidden="true" /> : <Inbox aria-hidden="true" />} tone={empty.done ? "good" : undefined} title={empty.title} text={empty.text}>{empty.action}</AdminListState>
            : phone || props.rowsOnly ? <PhoneRows {...props} /> : <Table {...props} openedByKeyRef={openedByKeyRef} />}
        </div>
        {selection && selection.ids.size > 0 && !phone && <div className="ui-list-selection" role="region" aria-label="Selected rows" onFocus={() => { focusedPlace.current = rows?.findIndex((row) => selection.ids.has(rowId(row))) ?? -1; }} onBlur={() => { focusedPlace.current = -1; }}><strong>{selection.ids.size} selected</strong>{selection.actions}<AdminButton size="small" kind="quiet" onClick={() => selection.onChange(new Set())}>Clear</AdminButton></div>}
        {!failure && <AdminPager one={one} many={many} shown={rows && !gone ? rows.length : null} total={rows ? total : null} page={page} pageSize={pageSize} fixedPageSize={fixedPageSize} sum={sum} onChange={onChange} />}
      </section>
      <OpenPlace value={openPlace}><OpenedByKey value={openedByKeyRef}>{preview}</OpenedByKey></OpenPlace>
      {filtersOpen && (phone || behindMore.length > 0) && <FilterPanel filters={phone ? filters : behindMore} one={one} many={many} total={rows ? total : null} onFilter={setFilter} onClear={phone ? clear : () => onChange({ filters: filterValues((filter) => filter.more ? filter.initial ?? "" : filter.value) })} onClose={() => setFiltersOpen(false)} />}
    </div>
  );
}

/** The page buttons under a list or a long table. */
export function AdminPager({ one, many, shown, total, page, pageSize, fixedPageSize, sum, onChange }: { one: string; many: string; /** The rows on this page; null while they load. */ shown: number | null; /** Null until it is known. */ total: number | null; page: number; pageSize: number; /** Leaves out the choice of rows per page. */ fixedPageSize?: boolean; sum?: ReactNode; onChange: (update: { page?: number; pageSize?: number }) => void }) {
  const pages = total === null ? null : Math.max(1, Math.ceil(total / pageSize));
  return <div className="ui-list-pager">
    <p role="status">{shown === null || total === null ? `Loading ${many}` : <><strong>{total === 0 ? 0 : `${(page - 1) * pageSize + 1}–${(page - 1) * pageSize + shown}`}</strong> of {total} {total === 1 ? one : many}{sum && total > 0 && <>, {sum}</>}</>}</p>
    {!fixedPageSize && <label>Rows<AdminSelect aria-label="Rows per page" value={pageSize} onChange={(event) => onChange({ pageSize: Number(event.target.value) })}>{ADMIN_PAGE_SIZES.map((size) => <option key={size}>{size}</option>)}</AdminSelect></label>}
    <PageButton label="Previous page" icon={<ChevronLeft aria-hidden="true" />} off={pages === null || page <= 1} onPage={() => onChange({ page: page - 1 })} />
    <span>Page {page} of {pages ?? "…"}</span>
    <PageButton label="Next page" icon={<ChevronRight aria-hidden="true" />} off={pages === null || page >= pages} onPage={() => onChange({ page: page + 1 })} />
  </div>;
}

/** Not `disabled` while the rows load or on the last page: the browser would drop the keyboard focus. */
function PageButton({ label, icon, off, onPage }: { label: string; icon: ReactNode; off: boolean; onPage: () => void }) {
  return <AdminIconButton size="small" label={label} icon={icon} aria-disabled={off || undefined} onClick={() => { if (!off) onPage(); }} />;
}

type FilterProps = { filter: AdminListFilter; onFilter: (name: string, value: string) => void };

/** A group's own box ticks everything in it. */
function CheckGroups({ filter, onFilter }: FilterProps) {
  const { name, groups = [] } = filter;
  const chosen = new Set(chosenOptions(filter).map(({ value }) => value));
  const set = (values: string[], on: boolean) => onFilter(name, groups.flatMap(({ options }) => options).map(({ value }) => value).filter((value) => values.includes(value) ? on : chosen.has(value)).join(","));
  return <div className="ui-list-checks">{groups.map(({ label, options }) => {
    const values = options.map(({ value }) => value);
    const ticked = values.filter((value) => chosen.has(value)).length;
    return <div key={label} role="group" aria-label={label}>
      <label className="ui-list-checks-group"><input type="checkbox" checked={ticked === values.length} ref={(input) => { if (input) input.indeterminate = ticked > 0 && ticked < values.length; }} onChange={() => set(values, ticked < values.length)} />{label}</label>
      {options.map((option) => <label key={option.value}><input type="checkbox" checked={chosen.has(option.value)} onChange={(event) => set([option.value], event.target.checked)} />{option.label}</label>)}
    </div>;
  })}</div>;
}

const CHECKS_WIDTH = 224;
/** The checkboxes under their button. They stay open while somebody chooses, and close when the focus or a click goes elsewhere. */
function InlineChecks({ filter, onFilter }: FilterProps) {
  const [open, setOpen] = useState(false);
  /** Near the right edge of the window the panel opens to the left. */
  const [toLeft, setToLeft] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    // On the document, because Safari does not focus a button or checkbox that is clicked, and before the open row, which then stays.
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key !== "Escape") return; event.preventDefault(); setOpen(false); button.current?.focus(); };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("keydown", closeOnEscape, true); };
  }, [open]);
  const chosen = chosenOptions(filter);
  return <div ref={box} className="ui-list-multi" onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={button} type="button" className="ui-list-filter" data-used={isUsed(filter) ? "" : undefined} aria-expanded={open} aria-controls={open ? id : undefined} onClick={(event) => { setToLeft(event.currentTarget.getBoundingClientRect().left + CHECKS_WIDTH > window.innerWidth - 8); setOpen(!open); }}>{filter.label}{chosen.length > 0 && `: ${chosen.length === 1 ? chosen[0].label : chosen.length}`}</button>
    {open && <div id={id} className="ui-list-multi-panel" style={{ width: CHECKS_WIDTH, [toLeft ? "right" : "left"]: 0 }} role="group" aria-label={filter.label}>
      <CheckGroups filter={filter} onFilter={onFilter} />
      <div><AdminButton size="small" kind="quiet" onClick={() => onFilter(filter.name, "")}>Clear</AdminButton><AdminButton size="small" onClick={() => { setOpen(false); button.current?.focus(); }}>Close</AdminButton></div>
    </div>}
  </div>;
}

/** The same checkboxes in the filter panel, where they open in place. */
function PanelChecks({ control, filter, onFilter }: FilterProps & { control: FieldControl }) {
  const [open, setOpen] = useState(false);
  const chosen = chosenOptions(filter).map(({ label }) => label);
  return <div className="ui-list-multi-field">
    <button {...control} type="button" aria-label={`${filter.label}: ${chosen.join(", ") || "All"}`} aria-expanded={open} onClick={() => setOpen(!open)}>{chosen.length > 2 ? `${chosen.length} chosen` : chosen.join(", ") || "All"}</button>
    {open && <CheckGroups filter={filter} onFilter={onFilter} />}
  </div>;
}

function InlineFilter({ filter, onFilter }: FilterProps) {
  const { name, label, value, options, all } = filter;
  if (filter.groups) return <InlineChecks filter={filter} onFilter={onFilter} />;
  if (!options) return <DayInput className="ui-list-filter ui-list-day" aria-label={label} value={value} onDay={(day) => onFilter(name, day)} />;
  return <select className="ui-list-filter" aria-label={label} data-used={value ? "" : undefined} value={value} onChange={(event) => onFilter(name, event.target.value)}>
    <option value="">{all ?? label}</option>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}

/** Waits until typing stops. A change of the address from outside, such as Back or "Clear filters", replaces what is typed. */
function ListSearch({ label, value, maxLength = 160, onSearch }: { label: string; value: string; maxLength?: number; onSearch: (value: string) => void }) {
  const [typed, setTyped] = useState(value);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (value === sent.current) return;
    clearTimeout(timer.current);
    sent.current = value;
    setTyped(value);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const send = (next: string) => {
    clearTimeout(timer.current);
    if (next === sent.current) return;
    sent.current = next;
    onSearch(next);
  };
  return <label className="ui-list-search"><span><Search aria-hidden="true" /></span><input type="search" aria-label={label} placeholder={label} maxLength={maxLength} value={typed}
    onChange={(event) => { const next = event.target.value; setTyped(next); clearTimeout(timer.current); timer.current = setTimeout(() => send(next.trim()), 300); }}
    onKeyDown={(event) => { if (event.key === "Enter") send(typed.trim()); }} /></label>;
}

function Table<Row, View extends string, Filter extends string>({ many, rows, columns, rowId, openId, leadsAway, sort, selection, onChange, openedByKeyRef }: AdminListProps<Row, View, Filter> & { openedByKeyRef: RefObject<string> }) {
  const ids = rows?.map(rowId) ?? [];
  const selected = ids.filter((id) => selection?.ids.has(id)).length;
  const hasBoxes = selection && !selection.inRow;
  const select = (changed: string[], on: boolean) => {
    const next = new Set(selection?.ids);
    for (const id of changed) if (on) next.add(id); else next.delete(id);
    selection?.onChange(next);
  };
  const open = (id: string, byKey: boolean) => {
    openedByKeyRef.current = byKey ? id : "";
    if (byKey && id === openId) document.querySelector<HTMLElement>(".ui-list-preview h2")?.focus();
    onChange({ open: id });
  };
  return (
    <table className="ui-list-table" data-bare={leadsAway || undefined}>
      <caption className="sr-only">{many}</caption>
      <thead><tr>
        {hasBoxes && <th scope="col" className="ui-list-check"><input type="checkbox" aria-label={`Select all ${many} on this page`} disabled={!ids.length} checked={ids.length > 0 && selected === ids.length} ref={(input) => { if (input) input.indeterminate = selected > 0 && selected < ids.length; }} onChange={(event) => select(ids, event.target.checked)} /></th>}
        {columns.map(({ id, label, width, wide, align, sort: field }) => {
          const direction = field && sort === field ? "ascending" : field && sort === `-${field}` ? "descending" : undefined;
          return <th key={id} scope="col" data-align={align} data-wide={wide} style={{ width }} aria-sort={direction}>{field
            ? <button type="button" onClick={() => onChange({ sort: direction === "ascending" ? `-${field}` : field })}>{label}{direction === "ascending" ? <ArrowUp aria-hidden="true" /> : direction && <ArrowDown aria-hidden="true" />}</button>
            : leadsAway ? <span className="sr-only">{label}</span> : label}</th>;
        })}
      </tr></thead>
      <tbody>
        {rows ? rows.map((row) => {
          const id = rowId(row);
          return <tr key={id} data-open={id === openId ? "" : undefined} onClick={(event) => { if (!(event.target as Element).closest("a, button, input, label")) onChange({ open: id }); }}>
            {hasBoxes && <td className="ui-list-check"><input type="checkbox" aria-label={`Select ${selection.label(row)}`} checked={selection.ids.has(id)} onChange={(event) => select([id], event.target.checked)} /></td>}
            {columns.map(({ id: column, wide, align, cell }, index) => <td key={column} data-align={align} data-wide={wide}>{index === 0 ? <button type="button" className="ui-list-open" data-row={id} aria-expanded={leadsAway ? undefined : id === openId} onClick={(event) => open(id, event.detail === 0)}>{cell(row)}</button> : cell(row)}</td>)}
          </tr>;
        }) : Array.from({ length: 12 }, (_, row) => <tr key={row} aria-hidden="true">{hasBoxes && <td />}{columns.map(({ id, wide }, column) => <td key={id} data-wide={wide}><i className="ui-list-shape" style={{ width: `${55 + (row * 10 + column * 15) % 35}%` }} /></td>)}</tr>)}
      </tbody>
    </table>
  );
}

function PhoneRows<Row, View extends string, Filter extends string>({ rows, rowId, openId, phoneRow, phoneGroup, phoneHref, rowsOnly, onChange }: AdminListProps<Row, View, Filter>) {
  if (!rows) return <div aria-hidden="true">{Array.from({ length: 7 }, (_, row) => <div key={row} className="ui-list-phone-row"><i className="ui-list-shape" style={{ width: `${48 + row * 11 % 24}%` }} /><i className="ui-list-shape" style={{ width: `${34 + row * 11 % 24}%` }} /></div>)}</div>;
  return <ul>{rows.map((row, index) => <li key={rowId(row)}>{phoneGroup && (index === 0 || phoneGroup(rows[index - 1]) !== phoneGroup(row)) && <h2 className="ui-list-phone-group">{phoneGroup(row)}</h2>}{phoneHref
    ? <Link className="ui-list-phone-row" href={phoneHref(row)}>{phoneRow(row)}</Link>
    : <button type="button" className="ui-list-phone-row" data-row={rowId(row)} aria-expanded={rowsOnly ? rowId(row) === openId : undefined} onClick={() => onChange({ open: rowId(row) })}>{phoneRow(row)}</button>}</li>)}</ul>;
}

function FilterPanel({ filters, one, many, total, onFilter, onClear, onClose }: { filters: AdminListFilter[]; one: string; many: string; total: number | null; onFilter: (name: string, value: string) => void; onClear: () => void; onClose: () => void }) {
  const panel = useAdminDialogFocus<HTMLElement>(true, onClose);
  return (
    <div className="ui-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={panel} className="ui-dialog" role="dialog" aria-modal="true" aria-labelledby="ui-list-filter-title">
        <div className="ui-dialog-body">
          <h2 id="ui-list-filter-title">Filter</h2>
          {filters.map((filter) => <AdminField key={filter.name} label={filter.label} error={filter.error}>{(control) => filter.groups ? <PanelChecks control={control} filter={filter} onFilter={onFilter} /> : !filter.options ? <DayInput {...control} value={filter.value} onDay={(day) => onFilter(filter.name, day)} /> : <AdminSelect {...control} value={filter.value} onChange={(event) => onFilter(filter.name, event.target.value)}><option value="">{filter.all ?? "All"}</option>{filter.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</AdminSelect>}</AdminField>)}
        </div>
        <div className="ui-dialog-actions"><AdminButton onClick={onClear}>Clear</AdminButton><AdminButton kind="main" onClick={onClose}>{total === null ? `Show ${many}` : `Show ${total} ${total === 1 ? one : many}`}</AdminButton></div>
      </section>
    </div>
  );
}

/** Facts and the next action of one row, beside the list. On a phone it covers the page. Opened with the keyboard, it takes the focus. Escape closes it and returns to the row. */
export function AdminListPreview({ id, title, titleLang, lead, badge, menu, onClose, actions, children }: { id: string; title: string; /** When the title is not English, such as a customer's words. */ titleLang?: string; /** Before the title, such as a person's initials. */ lead?: ReactNode; /** The state, beside the title. */ badge?: ReactNode; /** A More menu after the title, for actions a phone has no row for (#1185). */ menu?: ReactNode; onClose: () => void; /** Stay in view at the bottom. */ actions?: ReactNode; children: ReactNode }) {
  const phone = usePhone();
  const panel = useRef<HTMLElement>(null);
  const openPlace = useContext(OpenPlace);
  const latestId = useRef(id);
  useEffect(() => { latestId.current = id; }, [id]);
  // A phone always moves the focus, because there the list is out of sight. Not to the back arrow: after a link or a reload its label would show and cover the first facts (#1346).
  useEffect(() => { if (phone) panel.current?.querySelector<HTMLElement>("h2")?.focus(); }, [phone]);
  // With the keyboard the way here would lead through every row below. A mouse needs no focus here, so it stays on the row.
  const openedByKeyRef = useContext(OpenedByKey);
  useEffect(() => {
    if (phone || openedByKeyRef.current !== id) return;
    openedByKeyRef.current = "";
    // The preview can come late, when the person is somewhere else already.
    if ((document.activeElement as HTMLElement | null)?.dataset.row === id) panel.current?.querySelector<HTMLElement>("h2")?.focus();
  }, [id, phone, openedByKeyRef]);
  useEffect(() => () => {
    // Closed by its button, Escape or Back: the focus must not fall back to the top of the page.
    const row = latestId.current;
    setTimeout(() => { if (document.activeElement === document.body) focusRow(row, openPlace.current); }, 0);
  }, [openPlace]);
  // A step can take its own button away while the preview stays.
  const holdsFocus = useRef(false);
  useEffect(() => { if (holdsFocus.current && document.activeElement === document.body) panel.current?.querySelector<HTMLElement>("h2")?.focus(); });
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      // A dialog, menu or field that is open takes the key first.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[aria-modal=true], [role=menu]") || (event.target as Element).closest?.("input:not([type=checkbox], [type=radio]), textarea, select")) return;
      closeRef.current();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, []);
  return (
    <aside ref={panel} className="ui-list-preview" aria-label={`Preview: ${title}`} onFocus={() => { holdsFocus.current = true; }} onBlur={() => { holdsFocus.current = false; }}>
      <header>
        {phone && <AdminIconButton kind="quiet" label="Back to the list" icon={<ArrowLeft aria-hidden="true" />} onClick={onClose} />}
        {lead}
        <h2 tabIndex={-1} lang={titleLang}>{title}</h2>
        {badge && <span className="ui-list-preview-badge">{badge}</span>}
        {menu}
        {!phone && <AdminIconButton kind="quiet" size="small" label="Close preview" icon={<X aria-hidden="true" />} onClick={onClose} />}
      </header>
      <div className="ui-list-preview-body">{children}</div>
      {actions && <footer>{actions}</footer>}
    </aside>
  );
}

/** A whole area with nothing to show: why, and the next step. */
export function AdminListState({ icon, tone, title, text, children }: { icon: ReactNode; tone?: "blocked" | "good"; title: string; text: string; children?: ReactNode }) {
  return <div className="ui-list-state" data-tone={tone} role={tone === "blocked" ? "alert" : undefined}><span>{icon}</span><h2 tabIndex={-1}>{title}</h2><p>{text}</p>{children && <div>{children}</div>}</div>;
}

/** A list that did not load: what is safe, the support ID and another try. */
export function AdminListFailure({ many, failure, onRetry }: { many: string; failure: AdminQueryFailure; onRetry: () => void }) {
  const name = many[0].toUpperCase() + many.slice(1);
  return (
    <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title={`${name} did not load`} text={failure.status === 0 ? "Loading a list changes nothing. Check your connection and try again." : "Loading a list changes nothing. Try again, or send the support ID if it keeps failing."}>
      {failure.correlationId && <AdminCopySupportId id={failure.correlationId} />}
      <AdminButton kind="main" onClick={onRetry}>Try again</AdminButton>
    </AdminListState>
  );
}
