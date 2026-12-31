"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, Search, X } from "lucide-react";
import type { products } from "@/db/schema";
import { contactLine, countOrders, foundByName } from "./customers/customer-presentation";
import type { CustomerRow } from "./customers/types/customer-row";
import { onVisit } from "./menu";
import { berryColor, OrderPayment, orderLitres, orderMethod, OrderStatusBadge, type ProductLabel } from "./orders/list/order-presentation";
import type { AdminOrder } from "./orders/types/admin-order";
import { productUrl } from "./products/url-state";
import { reviewerName, type Review } from "./reviews/review-preview";
import { adminNavigationHref, type AdminNavigationItem } from "./shared/admin-links";
import { fetchAdminQuery, isAbortError } from "./shared/admin-query-result";
import { AdminButton, AdminIconButton, AdminProductName, initials } from "./ui/admin-controls";
import { usePhone } from "./ui/admin-list";
import { AdminSupportDetails } from "./ui/admin-messages";
import { useAdminDialogFocus } from "./ui/primitives";
import "./search-everything.css";

/** One box over the lists a person may open (#961). It asks those lists with `q`, so a search here finds what it finds there. */

const SHOWN = 5;
const MIN_LENGTH = 2;

type Row = { id: string; href: string; content: ReactNode };
type Source = { id: string; label: string; many: string; path: (q: string) => string; /** The module's own list with the same search. */ list: (q: string) => string; rows: (items: unknown[], labels: ProductLabel[], q: string) => Row[] };
type Answer = { rows: unknown[]; total: number } | { failed: true; supportId?: string };
type ProductItem = { product: typeof products.$inferSelect };

const source = <Item,>({ row, ...rest }: Omit<Source, "rows"> & { row: (item: Item, labels: ProductLabel[], q: string) => Row }): Source => ({ ...rest, rows: (items, labels, q) => (items as Item[]).map((item) => row(item, labels, q)) });
const lines = (title: ReactNode, detail: ReactNode) => <span className="ui-search-text"><strong>{title}</strong><span>{detail}</span></span>;
const listPath = (list: string, q: string) => `/api/admin/${list}?${new URLSearchParams({ q, page: "1", pageSize: String(SHOWN) })}`;
const readPage = (data: unknown) => { const page = data as { items?: unknown[]; total?: number } | undefined; return Array.isArray(page?.items) ? { items: page.items, total: page.total ?? page.items.length } : null; };
const go = <ChevronRight aria-hidden="true" />;

/** In the order of the groups. `id` is the module that must be open to the person. */
const SOURCES: Source[] = [
  source<CustomerRow>({
    id: "customers", label: "Customers", many: "customers",
    path: (q) => `/api/admin/customers?${new URLSearchParams({ q, limit: String(SHOWN) })}`,
    list: (q) => `/admin/customers?${new URLSearchParams({ q })}`,
    row: (customer, _labels, q) => ({ id: customer.id, href: `/admin/customers/${encodeURIComponent(customer.id)}`, content: <><span className="ui-account-initials" aria-hidden="true">{initials(customer.name)}</span>{lines(customer.name, [foundByName(q, customer), contactLine(customer), customer.metrics && countOrders(customer.metrics.totalOrders)].filter(Boolean).join(", "))}{go}</> }),
  }),
  source<AdminOrder>({
    id: "orders", label: "Orders", many: "orders",
    path: (q) => listPath("orders", q),
    // The search has archived orders too.
    list: (q) => `/admin/orders?${new URLSearchParams({ view: "ALL", archive: "ALL", q })}`,
    row: (order, labels) => ({ id: order.id, href: `/admin/orders/${encodeURIComponent(order.id)}`, content: <>{lines(order.customerName, <><AdminProductName color={berryColor(order, labels)}>{`${order.productNameEn} ${orderLitres(order.volumeMl)}, ${orderMethod(order).toLowerCase()}`}</AdminProductName><small>{order.publicReference}</small></>)}<span className="ui-search-state"><OrderStatusBadge status={order.status} /><span><OrderPayment order={order} /></span></span></> }),
  }),
  source<Review>({
    id: "reviews", label: "Reviews", many: "reviews",
    path: (q) => listPath("reviews", q),
    list: (q) => `/admin/reviews?${new URLSearchParams({ status: "all", q })}`,
    row: (review) => ({ id: review.id, href: `/admin/reviews?${new URLSearchParams({ status: "all", open: review.id })}`, content: <>{lines(`${reviewerName(review)}, ${review.rating} ${review.rating === 1 ? "star" : "stars"}`, review.displayText || review.originalText)}{go}</> }),
  }),
  source<ProductItem>({
    id: "products", label: "Products", many: "products",
    // As in the view its list opens with, so without archived products.
    path: (q) => `${listPath("products", q)}&view=all`,
    list: (q) => `/admin/products?${new URLSearchParams({ q })}`,
    row: ({ product }) => ({ id: product.id, href: productUrl(product.id), content: <>{lines(<AdminProductName color={product.color}>{product.nameEn}</AdminProductName>, product.nameFi)}{go}</> }),
  }),
];

/** The answers of every list for one search. They come together, so nothing moves under a finger or a pointer. */
function useAnswers(sources: Source[], q: string) {
  const [answered, setAnswered] = useState<{ q: string; answers: Record<string, Answer> }>({ q: "", answers: {} });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (q.length < MIN_LENGTH) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void Promise.all(sources.map(async ({ id, label, path }): Promise<[string, Answer]> => {
        try {
          const result = await fetchAdminQuery({ path: path(q), scope: "search-everything", fallbackMessage: `${label} did not load`, signal: request.signal, readData: readPage });
          return [id, result.ok ? { rows: result.data.items, total: result.data.total } : { failed: true, supportId: result.correlationId }];
        } catch (error) {
          if (isAbortError(error)) throw error;
          return [id, { failed: true }];
        }
      })).then((answers) => { if (!request.signal.aborted) setAnswered({ q, answers: Object.fromEntries(answers) }); }, () => undefined);
    }, 250);
    return () => { clearTimeout(timer); request.abort(); };
  }, [q, sources, version]);
  return { ...answered, retry: () => setVersion((current) => current + 1) };
}

/** The berries' colours, for people who may open Products. Without them the dot is hollow. */
function useProductLabels(allowed: boolean) {
  const [labels, setLabels] = useState<ProductLabel[]>([]);
  useEffect(() => {
    if (!allowed) return;
    const request = new AbortController();
    fetchAdminQuery({ path: "/api/admin/products?page=1&pageSize=100", scope: "search-everything", fallbackMessage: "Products did not load", signal: request.signal, readData: (data) => (data as { items?: ProductItem[] } | undefined)?.items ?? null })
      .then((result) => { if (result.ok) setLabels(result.data.map(({ product }) => product)); })
      .catch(() => undefined);
    return () => request.abort();
  }, [allowed]);
  return labels;
}

export function SearchEverything({ items, onClose }: { items: AdminNavigationItem[]; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const phone = usePhone();
  const q = typed.trim();
  const dialogRef = useAdminDialogFocus<HTMLElement>(true, onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const openIds = items.filter(({ enabled }) => enabled).map(({ id }) => id).join();
  const sources = useMemo(() => SOURCES.filter(({ id }) => openIds.split(",").includes(id)), [openIds]);
  const labels = useProductLabels(sources.some(({ id }) => id === "orders") && sources.some(({ id }) => id === "products"));
  const { q: answeredQ, answers, retry } = useAnswers(sources, q);

  const searches = q.length >= MIN_LENGTH && sources.length > 0;
  // The earlier results stay in view until the new ones are here.
  const waiting = searches && answeredQ !== q;
  const shown = searches ? sources.flatMap((entry) => { const answer = answers[entry.id]; return answer ? [{ ...entry, answer }] : []; }) : [];
  const pages = items.filter(({ id, label, enabled }) => enabled && id !== "storefront" && label.toLowerCase().includes(q.toLowerCase()));
  const found = shown.reduce((sum, { answer }) => sum + ("failed" in answer ? 0 : answer.total), 0) + pages.length;
  const failed = shown.filter(({ answer }) => "failed" in answer).map(({ label }) => label);
  const linkTo = (href: string) => ({ href, onClick: (event: Parameters<ReturnType<typeof onVisit>>[0]) => { onClose(); onVisit()(event); } });

  function onKeyDown(event: KeyboardEvent) {
    const links = [...dialogRef.current?.querySelectorAll<HTMLElement>(".ui-search-results a") ?? []];
    const typing = event.target === inputRef.current;
    if (event.key === "Enter" && typing) {
      event.preventDefault();
      // The first row still belongs to the earlier search.
      if (!waiting) links[0]?.click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const place = links.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
      (place < 0 ? inputRef.current : links[Math.min(place, links.length - 1)])?.focus();
    }
  }

  return (
    <div className="ui-search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="ui-search" role="dialog" aria-modal="true" aria-label="Search everything" onKeyDown={onKeyDown}>
        <div className="ui-search-top">
          {phone && <AdminIconButton className="ui-search-back" kind="quiet" label="Close search" icon={<ArrowLeft aria-hidden="true" />} onClick={onClose} />}
          <label><span><Search aria-hidden="true" /></span><input ref={inputRef} data-first-focus type="search" autoComplete="off" maxLength={160} aria-label="Search everything" placeholder={sources.length ? "Name, phone, order or berry" : "Find a page"} value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
          {typed && <AdminIconButton kind="quiet" label="Clear the search" icon={<X aria-hidden="true" />} onClick={() => { setTyped(""); inputRef.current?.focus(); }} />}
        </div>
        <p className="sr-only" role="status">{waiting ? "Searching" : q ? `${failed.length ? `${failed.join(", ")} did not load. ` : ""}${found} ${found === 1 ? "result" : "results"}` : ""}</p>
        <div className="ui-search-results" aria-busy={waiting || undefined}>
          {shown.map(({ id, label, many, list, rows, answer }) => "failed" in answer
            ? <section key={id} aria-label={label}><h2>{label}</h2><div className="ui-search-failed"><div><p>{label} did not load.</p>{answer.supportId && <AdminSupportDetails id={answer.supportId} />}</div><AdminButton size="small" onClick={retry}>Try again</AdminButton></div></section>
            : answer.rows.length > 0 && <section key={id} aria-label={label}>
              <h2>{label}</h2>
              <ul>{rows(answer.rows, labels, answeredQ).map((row) => <li key={row.id}><Link {...linkTo(row.href)}>{row.content}</Link></li>)}</ul>
              {answer.total > answer.rows.length && <Link className="ui-search-all" {...linkTo(list(answeredQ))}>See all {answer.total} {many}</Link>}
            </section>)}
          {pages.length > 0 && <section aria-label="Pages"><h2>Pages</h2><ul>{pages.map((item) => <li key={item.id}><Link {...linkTo(adminNavigationHref(item))}><span className="ui-search-text"><strong>{item.label}</strong></span>{go}</Link></li>)}</ul></section>}
          {!waiting && !failed.length && found === 0 && <p className="ui-search-none">{q.length < MIN_LENGTH ? "Type at least two letters." : `Nothing matches “${q}”.`}</p>}
          {waiting && shown.length === 0 && <p className="ui-search-none">Searching…</p>}
        </div>
      </section>
    </div>
  );
}
