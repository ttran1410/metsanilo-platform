"use client";

import { type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { formatLitres, formatStorefrontDate } from "@/lib/format";
import { orderLitres } from "../orders/list/order-presentation";
import { AdminHelp, AdminProductName } from "../ui/admin-controls";
import { AdminPager } from "../ui/admin-list";
import { ADMIN_PAGE_SIZES } from "../shared/use-admin-list";
import type { ReportOptions, TimelineEntry } from "./report-model";
import type { ReportGrouping } from "./url-state";

export type Figure = { label: string; value: string; /** Compared with the period before. */ change?: string; help?: string; href?: string };
/** The totals of the period, always four. */
export function Figures({ items }: { items: Figure[] }) {
  return <ul className="ui-report-figures">{items.map(({ label, value, change, help, href }) => {
    const content = <><span>{label}{help && <AdminHelp about={label.toLowerCase()} text={help} />}</span><p><strong>{value}</strong>{change && <small>{change}</small>}</p></>;
    return <li key={label}>{href ? <Link href={href}>{content}</Link> : <div>{content}</div>}</li>;
  })}</ul>;
}

export function Card({ title, note, legend, className = "", children }: { title: string; note?: string; legend?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`ui-report-card ${className}`.trim()} aria-label={title}><header><h2>{title}</h2>{note && <span>{note}</span>}{legend}</header>{children}</section>;
}

export type Column<Row> = { label: string; align?: "right"; width?: string; /** A phone leaves it out. */ wide?: boolean; cell: (row: Row) => ReactNode; total?: ReactNode };
export type TablePages = { page: number; pageSize: number; onChange: (update: { page?: number; pageSize?: number }) => void };
export function ReportTable<Row>({ caption, columns, rows, rowId, pages, plain = false }: { caption: string; columns: Array<Column<Row>>; rows: Row[]; rowId: (row: Row) => string; /** For the table that can be long; the others show all their rows. */ pages?: TablePages; /** A phone shows it without its headings. */ plain?: boolean }) {
  // An old link can name a page that is gone.
  const page = pages ? Math.min(pages.page, Math.ceil(rows.length / pages.pageSize) || 1) : 1;
  const shown = pages ? rows.slice((page - 1) * pages.pageSize, page * pages.pageSize) : rows;
  const place = ({ align, wide }: Column<Row>) => ({ "data-align": align, "data-computer": wide || undefined });
  return <>
    <table className="ui-list-table ui-report-table" data-plain={plain || undefined}>
      <caption className="sr-only">{caption}</caption>
      <thead><tr>{columns.map((column) => <th key={column.label} scope="col" style={{ width: column.width }} {...place(column)}>{column.label}</th>)}</tr></thead>
      <tbody>{shown.map((row) => <tr key={rowId(row)}>{columns.map((column) => <td key={column.label} {...place(column)}>{column.cell(row)}</td>)}</tr>)}</tbody>
      {columns.some(({ total }) => total !== undefined) && <tfoot><tr>{columns.map((column) => <td key={column.label} {...place(column)}>{column.total}</td>)}</tr></tfoot>}
    </table>
    {pages && rows.length > ADMIN_PAGE_SIZES[0] && <AdminPager one="row" many="rows" shown={shown.length} total={rows.length} page={page} pageSize={pages.pageSize} onChange={pages.onChange} />}
  </>;
}

const UNIT: Record<ReportGrouping, Intl.DateTimeFormatOptions> = { day: { day: "numeric", month: "short" }, week: { day: "numeric", month: "short" }, month: { month: "short", year: "2-digit" } };
type Bar = { date: string; amount: number; /** What stands on the bar. */ value: string; /** The same for a screen reader, after the day. */ words: string; /** Without parts the bar has one colour. */ parts?: Array<{ id: string; amount: number; color: string }> };
/** Where the bars stand close, their numbers have no unit. */
const isDense = (bars: number, phone: boolean) => bars > (phone ? 9 : 14);
/** An amount in time. The same numbers are read out as words. */
function BarChart({ label, bars, groupBy, phone }: { label: string; bars: Bar[]; groupBy: ReportGrouping; phone: boolean }) {
  const most = Math.max(1, ...bars.map(({ amount }) => amount));
  const dense = isDense(bars.length, phone);
  const every = !dense || (phone && groupBy === "day") ? 1 : phone ? 2 : Math.ceil(bars.length / 12);
  const name = (date: string) => formatStorefrontDate(groupBy === "month" ? `${date}-01` : date, "en", phone && groupBy === "day" ? { day: "numeric" } : UNIT[groupBy]);
  const words = (date: string) => `${groupBy === "week" ? "Week from " : ""}${formatStorefrontDate(groupBy === "month" ? `${date}-01` : date, "en", groupBy === "month" ? { month: "long", year: "numeric" } : { day: "numeric", month: "long" })}`;
  return (
    <ul className="ui-report-chart" data-dense={dense || undefined} tabIndex={dense ? 0 : undefined} aria-label={label}>
      {bars.map((bar, index) => {
        const text = `${words(bar.date)}: ${bar.words}`;
        return <li key={bar.date} title={text}>
          <span className="sr-only">{text}</span>
          <div aria-hidden="true">
            <strong>{bar.value}</strong>
            {bar.amount > 0 && <span className="ui-report-bar" style={{ "--ui-share": bar.amount / most } as CSSProperties}>{bar.parts
              ? bar.parts.map(({ id, color, amount }) => <i key={id} style={{ flexGrow: amount, background: color }} />)
              : <i style={{ flexGrow: 1, background: "var(--ui-report-bar)" }} />}</span>}
          </div>
          <span aria-hidden="true">{index % every === 0 ? name(bar.date) : " "}</span>
        </li>;
      })}
    </ul>
  );
}

/** Litres in time, one part of each bar per berry. */
export function LitresChart({ entries, groupBy, berries, phone }: { entries: TimelineEntry[]; groupBy: ReportGrouping; berries: Array<Pick<ReportOptions["products"][number], "id" | "nameEn" | "color">>; phone: boolean }) {
  return <BarChart label="Litres handed over" groupBy={groupBy} phone={phone} bars={entries.map(({ date, litres, byProduct }) => {
    const parts = berries.flatMap((berry) => { const part = byProduct.find(({ productId }) => productId === berry.id); return part ? [{ ...berry, volumeMl: part.volumeMl }] : []; });
    return {
      date, amount: litres,
      value: phone || isDense(entries.length, phone) ? formatLitres(litres, "fi") : orderLitres(litres),
      words: [orderLitres(litres), ...(parts.length > 1 ? parts.map(({ nameEn, volumeMl }) => `${nameEn} ${orderLitres(volumeMl)}`) : parts.map(({ nameEn }) => nameEn))].join(", "),
      parts: phone ? undefined : parts.map(({ id, color, volumeMl }) => ({ id, amount: volumeMl, color: color ? `var(--ui-product-${color})` : "var(--ui-line-control)" })),
    };
  })} />;
}

export function OpeningsChart({ entries, groupBy, phone }: { entries: Array<{ date: string; openings: number }>; groupBy: ReportGrouping; phone: boolean }) {
  return <BarChart label="Page openings" groupBy={groupBy} phone={phone} bars={entries.map(({ date, openings }) => ({ date, amount: openings, value: String(openings), words: String(openings) }))} />;
}

export const Legend = ({ berries }: { berries: Array<Pick<ReportOptions["products"][number], "id" | "nameEn" | "color">> }) => <span className="ui-report-legend" aria-hidden="true">{berries.map(({ id, nameEn, color }) => <AdminProductName key={id} color={color}>{nameEn}</AdminProductName>)}</span>;
