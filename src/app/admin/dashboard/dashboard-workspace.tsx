"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CheckCheck, CircleAlert, CircleCheck, CircleDot, PackageCheck, PackageOpen, RotateCw } from "lucide-react";
import type { Dashboard } from "@/domain/dashboard";
import type { NotMovedOrder } from "@/domain/operations";
import type { ContactChannel } from "@/domain/order-transitions";
import { formatStorefrontDate, localTimeInTimezone } from "@/lib/format";
import { codeOf, inboxFailure, isUnknown, watchToday } from "../inbox/inbox-requests";
import { moveOrders, refusalReason } from "../orders/actions/move-orders";
import { ConfirmOrdersDialog } from "../orders/detail/contact-customer";
import type { OrderDetail } from "../orders/detail/order-detail-query";
import { clock, orderLitres, orderMoney, STEPS, type ProductLabel } from "../orders/list/order-presentation";
import type { AdminOrder } from "../orders/types/admin-order";
import { shopTimezone, shopToday } from "../shared/shop-location";
import { AdminRequestError, adminRequest } from "../shared/admin-response";
import { isAbortError } from "../shared/admin-query-result";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { AdminButton, AdminButtonLink, AdminHelp, AdminIconButton, AdminProductName } from "../ui/admin-controls";
import { AdminHeading } from "../ui/admin-header-actions";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminConfirmDialog } from "../ui/primitives";
import type { DashboardCapabilities } from "./dashboard-capabilities";
import { NeedsYouNow, type NeedsActionItem } from "./needs-you-now";
import "./dashboard.css";

const STAGES = [
  { key: "intake", label: "To confirm", Icon: CircleDot, status: "NEW" },
  { key: "confirm", label: "Confirmed", phoneLabel: "To pack", Icon: CircleCheck, status: "CONFIRMED", board: true },
  { key: "packing", label: "Picking", Icon: PackageOpen, status: "PICKING", board: true },
  { key: "ready", label: "Ready", Icon: PackageCheck, status: "READY_STAGE" },
  { key: "done", label: "Handed over", Icon: CheckCheck, status: "FULFILLED&archive=ALL" },
] as const;

const weekday = (date: string, style: "short" | "long") => formatStorefrontDate(date, "en", { weekday: style });
const share = (part: number, whole: number) => `${whole > 0 ? Math.min(100, Math.max(0, part / whole * 100)) : 0}%`;

export function AdminDashboard({ initialData, products, capabilities }: { initialData?: Dashboard; products: ProductLabel[]; capabilities: DashboardCapabilities }) {
  const phone = usePhone();
  const [data, setData] = useState<Dashboard | null>(initialData ?? null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refused, setRefused] = useState<{ title: string; text: string; orderId?: string } | null>(null);
  const [confirming, setConfirming] = useState<Record<string, number>>({});
  const [asking, setAsking] = useState<{ item: NeedsActionItem; order: AdminOrder } | null>(null);
  const [running, setRunning] = useState(false);
  const [askingRun, setAskingRun] = useState(false);
  const [watching, setWatching] = useState(false);

  // Refresh, polling and reloads after a change overlap: only the latest request may update the page, and older ones are aborted.
  const latestRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    latestRequest.current?.abort();
    const request = new AbortController();
    latestRequest.current = request;
    try {
      const next = await adminRequest<Dashboard>("/api/admin/dashboard", { cache: "no-store", signal: request.signal });
      if (latestRequest.current !== request) return;
      setData(next);
      setFailed(false);
    } catch (error) {
      if (latestRequest.current !== request || isAbortError(error)) return;
      setFailed(true);
      if (!(error instanceof AdminRequestError)) void checkAdminConnection();
    } finally {
      if (latestRequest.current === request) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const first = initialData ? undefined : window.setTimeout(() => void load(), 0);
    const loadWhenSeen = () => { if (!document.hidden) void load(); };
    const interval = window.setInterval(loadWhenSeen, 30_000);
    const reload = () => void load();
    window.addEventListener("metsanilo:orders-refreshed", reload);
    document.addEventListener("visibilitychange", loadWhenSeen);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener("metsanilo:orders-refreshed", reload);
      document.removeEventListener("visibilitychange", loadWhenSeen);
      latestRequest.current?.abort();
      latestRequest.current = null;
    };
  }, [initialData, load]);

  /** Loads this page and the numbers in the menu. */
  function refresh() {
    setRefreshing(true);
    window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  }

  /** The row has no contact details, so the order is loaded before the question. */
  async function ask(item: NeedsActionItem) {
    setRefused(null);
    setConfirming((current) => ({ ...current, [item.orderId]: item.version }));
    try {
      const { order, identityReview } = await adminRequest<OrderDetail>(`/api/admin/orders/${item.orderId}`, { cache: "no-store" });
      // The list can be older than the order. Nobody may tell the customer of a cancelled order that it is confirmed.
      if (order.status !== "NEW" || identityReview) { refuse(item, "changed by someone else while you were working"); refresh(); }
      // An open window stays: two rows can be pressed before the first order has loaded.
      else setAsking((current) => current ?? { item, order });
    } catch (error) {
      refuse(item, error instanceof AdminRequestError && error.status < 500 ? error.message.replace(/\.$/, "") : "the order did not load");
    }
    setConfirming((current) => ({ ...current, [item.orderId]: 0 }));
  }
  const refuse = (item: NeedsActionItem, reason: string) => setRefused({ title: "The order was not confirmed.", text: `${[item.publicReference, item.customerName].filter(Boolean).join(", ")}: ${reason}.` });

  async function confirm({ item, order }: NonNullable<typeof asking>, contactChannel: ContactChannel) {
    setAsking(null);
    setConfirming((current) => ({ ...current, [item.orderId]: item.version }));
    const { failures } = await moveOrders([order], "CONFIRMED", { contactChannel });
    if (!failures.length) { showAdminToast(`${item.publicReference} ${STEPS.CONFIRMED.past}`); return; }
    setConfirming((current) => ({ ...current, [item.orderId]: 0 }));
    refuse(item, failures[0].reason);
  }

  /** Only while nobody watches: when a colleague was first, the row leaves and nothing changes. */
  async function watch() {
    setWatching(true);
    setRefused(null);
    try {
      await watchToday(null);
      showAdminToast("You watch the chat today");
    } catch (error) {
      if (codeOf(error) === "WATCH_CHANGED") showAdminToast("Somebody else was first. The Inbox says who watches today.");
      else setRefused({ ...inboxFailure(error, "Not saved."), ...(isUnknown(error) && { text: "It is not known if it was saved. The row leaves when somebody watches." }) });
    }
    // The row stays busy until the list is new, so nobody presses it twice.
    await load();
    setWatching(false);
  }

  async function runAutomation() {
    setRunning(true);
    setRefused(null);
    try {
      const { picking = 0, askedToCancel = 0, overdueReminders = 0, notMoved = [] } = await adminRequest<{ picking?: number; askedToCancel?: number; overdueReminders?: number; notMoved?: NotMovedOrder[] }>("/api/admin/automation/run", { method: "POST" });
      const rest = `${askedToCancel ? `Left, because the customer asked to cancel: ${askedToCancel}. ` : ""}Reminders: ${overdueReminders}.`;
      if (notMoved.length) setRefused({
        title: `${picking} ${STEPS.PICKING.past}, ${notMoved.length} not.`,
        text: `${notMoved.map(({ publicReference, code, reason }) => `${publicReference}: ${refusalReason({ code, message: reason })}`).join("; ")}. ${rest}`,
        orderId: notMoved.length === 1 ? notMoved[0].id : undefined,
      });
      else showAdminToast(`Automation ran. Moved to picking: ${picking}. ${rest}`);
    } catch (error) {
      setRefused({ title: "Automation did not finish.", text: error instanceof AdminRequestError && error.status < 500 ? error.message : "Check the orders, then run it again." });
    } finally {
      setRunning(false);
      window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
    }
  }

  const title = formatStorefrontDate(data?.businessDate ?? shopToday(), "en", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
  const heading = <AdminHeading>{phone ? "Today" : <>
    {title}
    {data && <span className="ui-dash-updated">Updated {clock(localTimeInTimezone(shopTimezone(), new Date(data.asOf)))}<AdminIconButton kind="quiet" size="small" label="Refresh" icon={<RotateCw aria-hidden="true" />} aria-busy={refreshing || undefined} onClick={refresh} /></span>}
  </>}</AdminHeading>;

  if (!data) return <main className="ui-dash">{heading}{failed
    ? <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="The dashboard did not load" text="Nothing was lost or changed. Check your connection and try again."><AdminButton kind="main" onClick={refresh}>Try again</AdminButton></AdminListState>
    : <div className="ui-dash-loading" role="status"><span className="sr-only">Loading the dashboard</span>{[1, 2, 3].map((card) => <i key={card} />)}</div>}</main>;

  const { funnel, needsAction, volume, lookahead, financials } = data;
  const { canReadOrders, canReadAvailability } = capabilities;
  const place = (id: string) => { const at = products.findIndex((product) => product.id === id); return at < 0 ? products.length : at; };
  const berries = [...volume?.byProduct ?? []].sort((a, b) => place(a.productId) - place(b.productId));
  // Without orders today, or with money still to collect, the day is only quiet.
  const finished = funnel && funnel.done.count > 0 && funnel.intake.count + funnel.confirm.count + funnel.packing.count + funnel.ready.count === 0 && !financials?.outstandingCents
    ? { orders: funnel.done.count, paid: Boolean(financials) } : undefined;
  return (
    <main className="ui-dash" data-phone={phone || undefined}>
      {heading}
      {refused && <AdminNote kind="partial-failure" title={refused.title} text={refused.text} action={refused.orderId && canReadOrders && <AdminButtonLink size="small" href={`/admin/orders/${refused.orderId}`}>Open the order</AdminButtonLink>} onClose={() => setRefused(null)} />}
      {failed && <AdminNote kind="blocking-error" title="This may be out of date." text="The newest numbers did not load." action={<AdminButton size="small" onClick={refresh}>Try again</AdminButton>} />}

      {funnel ? <ul className="ui-dash-stages" aria-label="Today's orders by stage">
        {STAGES.filter(({ key }) => !phone || key !== "done").map((stage) => {
          const { count, volumeMl } = funnel[stage.key];
          const { Icon } = stage;
          const content = <><span><Icon aria-hidden="true" />{phone && "phoneLabel" in stage ? stage.phoneLabel : stage.label}</span><p><strong>{count}</strong> <small>{orderLitres(volumeMl)}</small></p></>;
          const href = phone && "board" in stage ? "/admin/orders?mode=KANBAN" : `/admin/orders?view=TODAY&status=${stage.status}`;
          return <li key={stage.key}>{canReadOrders ? <Link href={href}>{content}</Link> : <div>{content}</div>}</li>;
        })}
      </ul> : <section className="ui-dash-card" aria-label="Today's orders by stage"><PartFailed onRetry={refresh} /></section>}

      <div className="ui-dash-columns ui-dash-top">
        {needsAction ? <NeedsYouNow needsAction={needsAction} waiting={data.waitingList ?? []} inbox={data.inbox ?? undefined} peopleFailed={(data.waitingList === null || data.inbox === null) && <PartFailed onRetry={refresh} />} products={products} capabilities={capabilities} phone={phone} confirming={confirming} onConfirm={(item) => void ask(item)} finished={finished} watching={watching} onWatch={() => void watch()}
          automation={capabilities.canTransitionOrders && <AdminButton size="small" saving={running} onClick={() => setAskingRun(true)}>Run automation</AdminButton>} />
          : <Card title="Needs you now"><PartFailed onRetry={refresh} /></Card>}

        <Card className="ui-dash-left" title="Left to sell today" link={canReadAvailability && { href: "/admin/availability", label: "Open", about: "availability" }}>
          {!volume ? <PartFailed onRetry={refresh} /> : <>
            <p className="ui-dash-figure"><strong>{orderLitres(volume.remainingMl)}</strong> of {orderLitres(volume.configuredMl)}</p>
            {berries.length === 0 ? <p className="ui-dash-empty">No litres are planned for today.</p> : <ul>{berries.map(({ productId, productName, remainingMl, configuredMl }) => {
              const color = products[place(productId)]?.color ?? null;
              return <li key={productId} title={`${productName}: ${orderLitres(remainingMl)} of ${orderLitres(configuredMl)} left`}>
                <AdminProductName color={color}>{productName}</AdminProductName>
                {!phone && <Bar share={share(remainingMl, configuredMl)} color={color ? `var(--ui-product-${color})` : "var(--ui-line-control)"} />}
                <span><strong>{orderLitres(remainingMl)}</strong>{!phone && " left"}</span>
              </li>;
            })}</ul>}
          </>}
        </Card>
      </div>

      <div className="ui-dash-columns ui-dash-bottom" data-alone={financials === undefined || undefined}>
        {!phone && <Card className="ui-dash-week" title="Reserved this week" help="Litres already reserved, out of the litres planned for each day.">
          {!lookahead ? <PartFailed onRetry={refresh} /> : <ul>{lookahead.map(({ date, reservedMl, configuredMl }, index) => {
            const day = index === 0 ? "Today" : weekday(date, "short");
            const content = <><strong>{orderLitres(reservedMl)}</strong><span className="ui-dash-column"><i style={{ height: share(reservedMl, configuredMl) }} /></span><span>{day}</span></>;
            const text = `${index === 0 ? "Today" : weekday(date, "long")}: ${orderLitres(reservedMl)} of ${orderLitres(configuredMl)} reserved`;
            return <li key={date} title={text}>{canReadAvailability ? <Link href={`/admin/availability?view=WEEK&startDate=${date}`} aria-label={text}>{content}</Link> : <div>{content}</div>}</li>;
          })}</ul>}
        </Card>}

        {/* Counts the orders planned for today. The report counts the money taken today (ADR-0023). */}
        {financials !== undefined && <Card className="ui-dash-money" title="Orders for today" link={capabilities.canReadPaymentsReport && { href: `/admin/reports?report=payments&from=${data.businessDate}&to=${data.businessDate}`, label: "Money taken today", about: "in Reports" }}>
          {!financials ? <PartFailed onRetry={refresh} /> : <>
            {!phone && <><p className="ui-dash-figure"><strong>{orderMoney(financials.outstandingCents)}</strong> still to collect</p>
              <Bar share={share(financials.collectedCents, financials.collectedCents + financials.outstandingCents)} color="var(--ui-action)" /></>}
            <dl>
              {phone && <div><dt>Still to collect</dt><dd>{orderMoney(financials.outstandingCents)}</dd></div>}
              <div><dt>Collected</dt><dd>{orderMoney(financials.collectedCents)}</dd></div>
              <div><dt>Booked</dt><dd>{orderMoney(financials.grossBookedCents)}</dd></div>
            </dl>
            {financials.pendingFeeCount > 0 && <p className="ui-dash-quiet">{financials.pendingFeeCount === 1 ? "1 order waits" : `${financials.pendingFeeCount} orders wait`} for a delivery fee.</p>}
          </>}
        </Card>}
      </div>
      {/* The rules are in `runAutomation`, src/domain/operations.ts. */}
      <AdminConfirmDialog open={askingRun} title="Run automation?" description="From 10.00, today’s confirmed orders move to Picking. An order whose customer asked to cancel stays. Staff get a reminder about new orders older than 15 minutes, and from 19.00 about orders still in Picking." confirmLabel="Run automation" onCancel={() => setAskingRun(false)} onConfirm={() => { setAskingRun(false); void runAutomation(); }} />
      {asking && <ConfirmOrdersDialog orders={[asking.order]} onClose={() => setAsking(null)} onConfirm={(channel) => void confirm(asking, channel)} />}
    </main>
  );
}

function Card({ title, help, link, className = "", children }: { title: string; help?: string; link?: false | { href: string; label: string; about: string }; className?: string; children: ReactNode }) {
  return <section className={`ui-dash-card ${className}`.trim()} aria-label={title}>
    <header><h2>{title}</h2>{help && <AdminHelp about={title.toLowerCase()} text={help} />}{link && <AdminButtonLink kind="quiet" size="small" href={link.href} aria-label={`${link.label} ${link.about}`}>{link.label}<ArrowRight aria-hidden="true" /></AdminButtonLink>}</header>
    {children}
  </section>;
}

const Bar = ({ share, color }: { share: string; color: string }) => <span className="ui-dash-bar" aria-hidden="true"><i style={{ width: share, background: color } as CSSProperties} /></span>;

function PartFailed({ onRetry }: { onRetry: () => void }) {
  return <div className="ui-dash-failed" role="alert"><p>This did not load.</p><AdminButton size="small" onClick={onRetry}>Try again</AdminButton></div>;
}
