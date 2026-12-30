"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { contactLine, countOrders } from "./customers/customer-presentation";
import type { CustomerRow } from "./customers/types/customer-row";
import { onVisit } from "./menu";
import { OrderBerries, orderDay, orderMethod, OrderPayment, OrderStatusBadge } from "./orders/list/order-presentation";
import type { AdminOrder } from "./orders/types/admin-order";
import { useAdminDialogFocus } from "./presentation";
import { packagePrices, ProductStateBadge, type ProductItem } from "./products/product-presentation";
import { productUrl } from "./products/url-state";
import { reviewerName, type Review } from "./reviews/review-preview";
import { adminNavigationHref, type AdminNavigationItem } from "./shared/admin-links";
import { useAdminListData } from "./shared/use-admin-list";
import { AdminButton, AdminIconButton, AdminProductName, initials } from "./ui/admin-controls";
import "./search-everything.css";

/** Rows in each group. Its last line leads to the whole list. */
const SHOWN = 5;
const SHORTEST = 2;
/** The letters may still change this soon after the last one. */
const PAUSE_MS = 200;

type Found<Item> = ReturnType<typeof useAdminListData<{ items: Item[]; total: number }>>;
type Page = { href: string; label: string; module?: string };

function pagesNamed(text: string, items: AdminNavigationItem[]): Page[] {
  const open = items.filter(({ enabled }) => enabled);
  if (!text) return open.filter(({ group }) => group).map((item) => ({ href: adminNavigationHref(item), label: item.label }));
  const pages = open.flatMap((item): Page[] => [{ href: adminNavigationHref(item), label: item.label }, ...(item.shortcuts ?? []).map(({ href, label }) => ({ href, label, module: item.label }))]);
  return pages.filter(({ href, label }, index) => label.toLowerCase().includes(text.toLowerCase()) && pages.findIndex((page) => page.href === href) === index).slice(0, SHOWN);
}

const go = <ChevronRight className="ui-search-go" aria-hidden="true" />;
function Row({ href, onOpen, children }: { href: string; onOpen: () => void; children: ReactNode }) {
  return <li><Link href={href} onClick={onVisit(href, onOpen)}>{children}</Link></li>;
}

/**
 * One box for customers, orders, products, reviews and the pages of the admin (#961). It asks the lists themselves, and
 * only those the person may read, so each finds here what it finds on its own page.
 */
export function SearchEverything({ items, onClose }: { items: AdminNavigationItem[]; onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useAdminDialogFocus<HTMLElement>(true, onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const text = typed.trim();
  useEffect(() => {
    const pause = window.setTimeout(() => setAsked(text.length < SHORTEST ? "" : text), PAUSE_MS);
    return () => window.clearTimeout(pause);
  }, [text]);

  const q = encodeURIComponent(asked);
  const pathFor = (module: string, path: string) => asked && items.some(({ id, enabled }) => id === module && enabled) ? path : null;
  const paths = {
    customers: pathFor("customers", `/api/admin/customers?q=${q}&limit=${SHOWN}`),
    orders: pathFor("orders", `/api/admin/orders?q=${q}&pageSize=${SHOWN}`),
    products: pathFor("products", `/api/admin/products?q=${q}&pageSize=${SHOWN}`),
    reviews: pathFor("reviews", `/api/admin/reviews?q=${q}&pageSize=${SHOWN}`),
  };
  const customers: Found<CustomerRow> = useAdminListData(paths.customers, "search-customers", "Customers");
  const orders: Found<AdminOrder> = useAdminListData(paths.orders, "search-orders", "Orders");
  const products: Found<ProductItem> = useAdminListData(paths.products, "search-products", "Products");
  const reviews: Found<Review> = useAdminListData(paths.reviews, "search-reviews", "Reviews");

  const pages = pagesNamed(text, items);
  const lists = [[paths.customers, customers], [paths.orders, orders], [paths.products, products], [paths.reviews, reviews]] as const;
  const searching = text.length >= SHORTEST;
  const waiting = searching && (text !== asked || lists.some(([path, { data, failure }]) => path && !data && !failure));
  const failed = lists.some(([path, { failure }]) => path && failure);
  const found = pages.length + lists.reduce((sum, [, { data }]) => sum + (data?.total ?? 0), 0);

  function onKeyDown(event: KeyboardEvent) {
    const steps = [...dialogRef.current!.querySelectorAll<HTMLElement>("input, .ui-search-results :is(a, button)")];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      steps[Math.max(0, Math.min(steps.length - 1, steps.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }
    // Rows of the text before this one may still show, so Enter waits for the answer.
    if (event.key === "Enter" && event.target === inputRef.current && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!waiting || pages.length > 0) dialogRef.current!.querySelector<HTMLElement>(".ui-search-results a")?.click();
    }
  }

  function group<Item>(title: string, path: string | null, { data, latest, failure, retry }: Found<Item>, all: string, row: (item: Item) => ReactNode) {
    // The last answer stays until the next one comes, so the rows do not jump with every letter.
    const shown = failure ? null : data ?? latest;
    if (!searching || !path || (!failure && !shown?.items.length)) return null;
    return <section aria-label={title}>
      <h3>{title}</h3>
      {failure && <p className="ui-search-failed" role="alert">{title} did not load.<AdminButton size="small" onClick={retry}>Try again</AdminButton></p>}
      {shown && <ul>{shown.items.map(row)}</ul>}
      {shown && shown.total > shown.items.length && <ul><Row href={all} onOpen={onClose}><span className="ui-search-all">Show all {shown.total}</span></Row></ul>}
    </section>;
  }

  return (
    <div className="ui-dialog-backdrop ui-search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="ui-search" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="sr-only">Search everything</h2>
        <div className="ui-search-top">
          <AdminButton kind="quiet" className="ui-button-icon ui-search-close" aria-label="Close search" icon={<ChevronLeft aria-hidden="true" />} onClick={onClose}><kbd aria-hidden="true">Esc</kbd></AdminButton>
          <label><span aria-hidden="true"><Search /></span><input ref={inputRef} data-first-focus type="text" aria-label="Search everything" placeholder="Customer, order, product or review" value={typed} maxLength={160} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" onChange={(event) => setTyped(event.target.value)} /></label>
          {typed && <AdminIconButton kind="quiet" size="small" label="Clear" icon={<X aria-hidden="true" />} onClick={() => { setTyped(""); inputRef.current?.focus(); }} />}
        </div>
        <div className="ui-search-results" aria-busy={waiting}>
          {pages.length > 0 && <section aria-label="Pages"><h3>{text ? "Pages" : "Go to"}</h3><ul>{pages.map(({ href, label, module }) => <Row key={href} onOpen={onClose} href={href}><span><strong>{label}</strong>{module && <small>{module}</small>}</span>{go}</Row>)}</ul></section>}
          {group("Customers", paths.customers, customers, `/admin/customers?q=${q}`, (customer) => <Row key={customer.id} onOpen={onClose} href={`/admin/customers/${encodeURIComponent(customer.id)}`}>
            <span className="ui-account-initials" aria-hidden="true">{initials(customer.name)}</span>
            <span><strong>{customer.name}</strong><small>{contactLine(customer)}, {countOrders(customer.metrics?.totalOrders ?? 0)}</small></span>{go}
          </Row>)}
          {group("Orders", paths.orders, orders, `/admin/orders?view=ALL&archive=ALL&q=${q}`, (order) => <Row key={order.id} onOpen={onClose} href={`/admin/orders/${encodeURIComponent(order.id)}`}>
            <span><strong>{order.customerName}</strong><small className="ui-search-berries"><OrderBerries order={order} products={[]} /><span>, {orderMethod(order).toLowerCase()} {orderDay(order.fulfillmentDate)}</span></small></span>
            <span className="ui-search-end"><OrderStatusBadge status={order.status} /><small><OrderPayment order={order} /></small></span>
          </Row>)}
          {group("Products", paths.products, products, `/admin/products?q=${q}`, (item) => <Row key={item.product.id} onOpen={onClose} href={productUrl(item.product.id)}>
            <span><strong><AdminProductName color={item.product.color}>{item.product.nameEn}</AdminProductName></strong><small>{packagePrices(item) || "No package"}</small></span>
            <span className="ui-search-end"><ProductStateBadge item={item} short /></span>
          </Row>)}
          {group("Reviews", paths.reviews, reviews, `/admin/reviews?status=all&q=${q}`, (review) => <Row key={review.id} onOpen={onClose} href={`/admin/reviews?status=all&open=${encodeURIComponent(review.id)}`}>
            <span><strong>{reviewerName(review)}, {review.rating} {review.rating === 1 ? "star" : "stars"}</strong><small>{review.displayText || review.originalText}</small></span>{go}
          </Row>)}
          {waiting && found === 0 && <p className="ui-search-empty">Searching…</p>}
          {searching && !waiting && !failed && found === 0 && <p className="ui-search-empty"><strong>Nothing found for “{asked}”</strong>Try a name, a phone number or an order number.</p>}
          {text.length > 0 && !searching && pages.length === 0 && <p className="ui-search-empty">Type at least {SHORTEST} letters.</p>}
        </div>
        <p className="sr-only" role="status">{searching && !waiting ? `${found} ${found === 1 ? "result" : "results"}` : ""}</p>
      </section>
    </div>
  );
}
