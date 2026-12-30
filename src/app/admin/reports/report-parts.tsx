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
/** Litres in time, one part of each bar per berry. The same numbers are read out as words. */
export function LitresChart({ entries, groupBy, berries, phone }: { entries: TimelineEntry[]; groupBy: ReportGrouping; berries: Array<Pick<ReportOptions["products"][number], "id" | "nameEn" | "color">>; phone: boolean }) {
  const most = Math.max(1, ...entries.map(({ litres }) => litres));
  const dense = entries.length > (phone ? 9 : 14);
  const every = !dense || (phone && groupBy === "day") ? 1 : phone ? 2 : Math.ceil(entries.length / 12);
  const name = (date: string) => formatStorefrontDate(groupBy === "month" ? `${date}-01` : date, "en", phone && groupBy === "day" ? { day: "numeric" } : UNIT[groupBy]);
  const words = (date: string) => `${groupBy === "week" ? "Week from " : ""}${formatStorefrontDate(groupBy === "month" ? `${date}-01` : date, "en", groupBy === "month" ? { month: "long", year: "numeric" } : { day: "numeric", month: "long" })}`;
  return (
    <ul className="ui-report-chart" data-dense={dense || undefined} tabIndex={dense ? 0 : undefined} aria-label="Litres handed over">
      {entries.map(({ date, litres, byProduct }, index) => {
        const parts = berries.flatMap((berry) => { const part = byProduct.find(({ productId }) => productId === berry.id); return part ? [{ ...berry, volumeMl: part.volumeMl }] : []; });
        const text = `${words(date)}: ${[orderLitres(litres), ...(parts.length > 1 ? parts.map(({ nameEn, volumeMl }) => `${nameEn} ${orderLitres(volumeMl)}`) : parts.map(({ nameEn }) => nameEn))].join(", ")}`;
        return <li key={date} title={text}>
          <span className="sr-only">{text}</span>
          <div aria-hidden="true">
            <strong>{phone || dense ? formatLitres(litres, "fi") : orderLitres(litres)}</strong>
            {litres > 0 && <span className="ui-report-bar" style={{ "--ui-share": litres / most } as CSSProperties}>{phone
              ? <i style={{ flexGrow: 1, background: "var(--ui-report-bar)" }} />
              : parts.map(({ id, color, volumeMl }) => <i key={id} style={{ flexGrow: volumeMl, background: color ? `var(--ui-product-${color})` : "var(--ui-line-control)" }} />)}</span>}
          </div>
          <span aria-hidden="true">{index % every === 0 ? name(date) : " "}</span>
        </li>;
      })}
    </ul>
  );
}

export const Legend = ({ berries }: { berries: Array<Pick<ReportOptions["products"][number], "id" | "nameEn" | "color">> }) => <span className="ui-report-legend" aria-hidden="true">{berries.map(({ id, nameEn, color }) => <AdminProductName key={id} color={color}>{nameEn}</AdminProductName>)}</span>;
